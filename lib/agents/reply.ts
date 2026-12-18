/** Agent 7, Reply Management. Understands a reply in the context of its thread and decides what happens next. */
import { isDemo } from '../config';
import { j, one, q, tx } from '../db';
import { settings } from '../settings';
import { readReply, type ReplyRead } from '../ai';
import { gmailThread, googleAccount } from '../connectors/google';
import { stripQuoted } from '../rules/email';
import { addBusinessDays, fmtSlot } from '../rules/slots';
import { company, enqueue, log, message, review, setStatus, thread, type Message } from './memory';
import { draftReply, stopContact } from './outreach';

/** Read only the Gmail threads this app started. */
export async function pollReplies(): Promise<string> {
  if (isDemo() || !(await googleAccount())) return 'No inbox to check';
  const threads = await q<{ thread_id: string; company_id: number }>(`select distinct thread_id, company_id from messages where thread_id is not null and not simulated and at > now() - interval '60 days'`);
  let n = 0;
  for (const t of threads) {
    const g = await gmailThread(t.thread_id);
    if (await one(`select 1 from messages where company_id=$1 and status='sending'`, [t.company_id])) continue;
    if (g.lastRfcId) await q(`update messages set rfc_id=$2 where id=(select id from messages where thread_id=$1 order by at desc, id desc limit 1)`, [t.thread_id, g.lastRfcId]);
    for (const m of g.mine) // something the Growth Lead wrote directly in Gmail still counts as our turn taken
      await q(`insert into messages(company_id,direction,kind,subject,body,status,approved_hash,provider_id,thread_id,rfc_id,at) values($1,'out','reply',$2,$3,'sent','written-in-gmail',$4,$5,$6,$7) on conflict do nothing`, [t.company_id, m.subject, stripQuoted(m.body), m.id, t.thread_id, m.rfcId, m.at]);
    for (const m of g.incoming) {
      if (/mailer-daemon|postmaster/i.test(m.from)) { await bounced(t.company_id, m.id, t.thread_id, m.body, m.at); continue; }
      if (await receive(t.company_id, { subject: m.subject, body: m.body, providerId: m.id, threadId: t.thread_id, rfcId: m.rfcId, at: m.at, auto: m.auto })) n++;
    }
  }
  return `${n} new replies`;
}
async function bounced(companyId: number, id: string, threadId: string, body: string, at: Date) {
  const r = await one(`insert into messages(company_id,direction,kind,subject,body,status,provider_id,thread_id,at,analysis) values($1,'in','incoming','Delivery failed',$2,'received',$3,$4,$5,$6) on conflict do nothing returning id`, [companyId, body.slice(0, 1000), id, threadId, at, j({ intent: 'bounced', summary: 'The email could not be delivered.', action: 'Choose another address' })]);
  if (!r) return;
  await q(`update contacts set email_status='invalid' where company_id=$1 and selected`, [companyId]);
  await setStatus(companyId, 'needs_review', 'The email bounced', 'Reply management');
  await review('contact', 'An email bounced', 'The address does not accept mail. Enter another one or choose someone else.', { companyId });
}

export async function receive(companyId: number, m: { subject: string; body: string; providerId: string; threadId: string; rfcId?: string | null; at?: Date; auto?: boolean; simulated?: boolean }): Promise<number | null> {
  return tx(async () => {
    const p = await one<{ id: number }>('select id from contacts where company_id=$1 and selected', [companyId]);
    const r = await one<{ id: number }>(`insert into messages(company_id,contact_id,direction,kind,subject,body,status,provider_id,thread_id,rfc_id,at,simulated,facts) values($1,$2,'in','incoming',$3,$4,'received',$5,$6,$7,$8,$9,$10) on conflict do nothing returning id`,
      [companyId, p?.id ?? null, m.subject, stripQuoted(m.body).slice(0, 20000), m.providerId, m.threadId, m.rfcId ?? null, m.at ?? new Date(), m.simulated ?? false, j({ auto: m.auto ?? false })]);
    if (r) await enqueue('reply.process', { messageId: r.id }, { companyId });
    return r?.id ?? null;
  });
}

export async function processReply(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (m.analysis?.handled) return 'Already handled';
  const c = await company(m.company_id), s = await settings(), t = await thread(c.id);
  const before = t.filter((x) => x.id !== m.id), lastOut = before.findLast((x) => x.direction === 'out');
  const meeting = await one<{ offered: string[]; status: string }>(`select offered, status from meetings where company_id=$1 and status <> 'cancelled'`, [c.id]);
  const offered = (meeting?.status === 'proposing' ? meeting.offered : []).map((x) => fmtSlot(x));
  const a = m.analysis?.intent ? (m.analysis as ReplyRead) : await readReply({
    text: m.body, subject: m.subject, auto: !!m.facts?.auto, lastKind: lastOut?.kind ?? null, offered, productFacts: s.productFacts, now: new Date(m.at),
    thread: before.slice(-6).map((x) => `${x.direction === 'out' ? 'Us' : 'Them'}: ${x.body}`).join('\n\n'),
  });
  return tx(() => act(m, a, c.status, s, meeting?.status ?? null));
}

async function act(m: Message, a: ReplyRead, was: string, s: Awaited<ReturnType<typeof settings>>, meeting: string | null): Promise<string> {
  const id = m.company_id, c = await company(id);
  const done = async (action: string, human = false) => {
    await q('update messages set analysis=$2 where id=$1', [m.id, j({ ...a, action, human, handled: true })]);
    await log('Reply management', `${a.summary} ${action}`, { companyId: id });
    return action;
  };
  const askPerson = async (kind: string, title: string, action: string, payload = {}) => {
    if (c.status !== 'meeting_booked') await setStatus(id, 'needs_review', a.summary, 'Reply management');
    await review(kind, title, a.summary, { companyId: id, messageId: m.id, payload });
    return done(action, true);
  };
  if (a.intent !== 'out_of_office') await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]); // drafts written before this reply are out of date

  if (a.intent === 'out_of_office') { // neither yes nor no, so the status stays where it was
    const back = a.return_date && !isNaN(+new Date(a.return_date)) ? new Date(`${a.return_date}T00:00:00+05:30`) : null;
    const until = back && back > new Date() ? addBusinessDays(back, 1) : addBusinessDays(new Date(), s.oooDefaultDays);
    await q('update companies set snooze_until=$2 where id=$1', [id, until]);
    if (a.other_contact) await review('alt_contact', `${c.name} named another contact`, `${a.other_contact} was given while your contact is away. Nothing is sent to them unless you decide to.`, { companyId: id, messageId: m.id });
    return done(`Waiting until ${fmtSlot(until).split(',')[0]}.`);
  }
  if (c.status === 'rejected') return askClosed();
  if (c.status !== 'meeting_booked') await setStatus(id, 'replied', 'They replied', 'Reply management');

  if (a.intent === 'unsubscribe' && a.confidence >= 0.5) { await stopContact(id, 'Asked not to be contacted again', 'Reply management'); return done('No more emails will be sent.'); }
  if (meeting === 'booked' || meeting === 'agreed') return askPerson('booked_reply', `${c.name} wrote after booking`, 'Read it and change the call if needed.');
  if (a.confidence < 0.7) return askPerson('ambiguous', `Unclear reply from ${c.name}`, 'Needs your reading.');
  switch (a.intent) {
    case 'not_interested': await stopContact(id, 'Declined', 'Reply management'); return done('Closed. No follow-ups will be sent.');
    case 'interested':
      await setStatus(id, 'interested', a.summary, 'Reply management');
      await enqueue('schedule.propose', { companyId: id }, { companyId: id });
      return done('Finding times for a call.');
    case 'accepts_time': case 'suggests_time':
      await setStatus(id, 'interested', a.summary, 'Reply management');
      await enqueue('schedule.reply', { messageId: m.id }, { companyId: id });
      return done('Checking the calendar.');
    case 'product_question': {
      const fact = a.fact ? s.productFacts[a.fact - 1] : null;
      if (!fact || !a.answer) return askPerson('question', `${c.name} asked something the app can't verify`, 'Answer it yourself. No approved product fact covers this.', { question: a.question });
      // Even a supported answer goes out as the approved fact, as a draft.
      await draftReply(id, `${fact}\n\nWould a short call help with the details?`, 'reply', `ans:${m.id}`, { productFact: fact });
      return done('Answer drafted from an approved product fact.', true);
    }
    default: return askPerson('ambiguous', `Unclear reply from ${c.name}`, 'Needs your reading.');
  }
  async function askClosed() {
    await review('closed_reply', `${c.name} wrote again after declining`, a.summary, { companyId: id, messageId: m.id });
    return done('Read it and decide whether to reopen.', true);
  }
}
