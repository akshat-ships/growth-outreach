/** Agent 6, Outreach. Writes drafts, waits for approval, and sends exactly the text that was approved. */
import { isDemo, Permanent } from '../config';
import { j, one, q, tx } from '../db';
import { settings, type Settings } from '../settings';
import { writeFollowUp, writeIntro, type DraftInput } from '../ai';
import { gmailReady, gmailSend } from '../connectors/google';
import { HttpError } from '../connectors/http';
import { checkDraft, hashOf, type Check } from '../rules/email';
import { addBusinessDays, fmtSlot } from '../rules/slots';
import { company, dropDrafts, enqueue, log, message, resolveReviews, review, saveDraft, selectedContact, setStatus, thread, type Message } from './memory';

const sign = (s: Settings, optOut = true) => `\n\n--\n${s.senderName}\n${s.senderTitle}${optOut && s.optOut ? `\n\n${s.optOut}` : ''}`;
export type Pref = { key: string; category: string; rule: string; state: string; value: any };

export async function limits() {
  const prefs = await q<Pref>(`select * from preferences where state='active' order by id`);
  const v = (k: string, d: number) => Number(prefs.find((p) => p.key === k)?.value?.max_words ?? d);
  return { prefs, maxCta: Math.max(4, v('short_cta', 14)), maxWords: Math.max(40, v('shorter_email', 110)), avoid: prefs.flatMap((p) => (p.value?.phrase ? [String(p.value.phrase)] : [])) };
}

export async function draftIntro(companyId: number): Promise<string> {
  const c = await company(companyId), p = await selectedContact(companyId);
  if (c.suppressed || !p?.email) return 'Skipped: no approved contact';
  const prior = await q<Message>(`select * from messages where company_id=$1 and kind='intro'`, [companyId]);
  if (prior.some((m) => m.status !== 'discarded')) return 'An intro already exists';
  const ev = await q(`select id, signal, claim, quote, job_title, source from evidence where company_id=$1 and basis <> 'inferred' order by strength desc, id limit 10`, [companyId]);
  if (!ev.length) throw new Permanent('There is no verified evidence to base an email on');
  const s = await settings(), l = await limits();
  const examples = (await q<{ body: string }>(`select body from messages where kind='intro' and status='sent' order by at desc limit 3`)).map((m) => m.body.split('\n--\n')[0]);
  const input: DraftInput = { company: c, contact: p, evidence: ev, prefs: l.prefs, examples, productFacts: s.productFacts, maxCta: l.maxCta, maxWords: l.maxWords, fix: [] };

  let d = await writeIntro(input), checks: Check[] = [], body = '';
  for (let round = 0; ; round++) {
    body = `${d.greeting}\n\n${d.opening}\n\n${d.challenge}\n\n${d.value} ${d.ask}`.trim() + sign(s);
    checks = checkDraft(body, { maxCta: l.maxCta, maxWords: l.maxWords, avoid: l.avoid, anchors: [c.name, ...ev.map((e) => e.job_title ?? '')] });
    if (round === 1 || checks.every((x) => x.ok)) break;
    d = await writeIntro({ ...input, fix: checks.filter((x) => !x.ok).map((x) => x.label) });
  }
  await tx(async () => {
    const id = await saveDraft({ companyId, contactId: p.id, kind: 'intro', subject: d.subject, body, dedupe: `intro:${companyId}:${prior.length}`,
      facts: { evidence: d.evidence_used.filter((i) => ev.some((e) => e.id === i)), checks } });
    if (id) await setStatus(companyId, 'pending_approval', `Intro for ${p.name} is ready to review`, 'Outreach');
  });
  return 'Draft ready';
}

/** The only door out. Records approval against the exact text, then queues the send. */
export async function approve(messageId: number, subject: string, body: string) {
  subject = subject.trim(); body = body.replace(/\r\n/g, '\n').trim();
  if (!subject || !body) throw new Permanent('The subject and body cannot be empty');
  await tx(async () => {
    const m = await one<Message>('select * from messages where id=$1 for update', [messageId]);
    if (m?.status !== 'draft') throw new Permanent('This email is no longer waiting for approval');
    const c = await company(m.company_id), p = await selectedContact(m.company_id);
    if (c.suppressed) throw new Permanent(`${c.name} asked not to be contacted`);
    if (!p?.email || p.id !== m.contact_id) throw new Permanent('The contact changed since this was written. Discard it and write a new one');
    if (m.kind === 'slots' && (m.facts?.slots ?? []).some((x: string) => !body.includes(fmtSlot(x)))) throw new Permanent('The times in the email no longer match the ones being held. Use "Find other times" instead of editing them');
    await q(`update messages set subject=$2, body=$3, status='approved', approved_hash=$4, approved_at=now() where id=$1`, [messageId, subject, body, hashOf(subject, body)]);
    await log('Outreach', `Approved the ${LABEL[m.kind]} to ${p.name}`, { companyId: c.id, by: 'person' });
    await enqueue('outreach.send', { messageId }, { companyId: c.id });
    if (m.kind === 'intro' || m.kind === 'follow_up') await enqueue('learning.capture', { messageId }, { companyId: c.id });
  });
}
export const LABEL: Record<string, string> = { intro: 'intro email', follow_up: 'follow-up', reply: 'reply', slots: 'call times', incoming: 'reply' };

export async function sendMessage(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (m.status === 'sending') return unknown(m, 'The app stopped while this was being sent.');
  if (m.status !== 'approved') return `Nothing to send (${m.status})`;
  if (m.approved_hash !== hashOf(m.subject, m.body)) throw new Permanent('The text changed after approval, so it was not sent');
  const c = await company(m.company_id), p = await one('select * from contacts where id=$1', [m.contact_id]);
  if (c.suppressed) { await q(`update messages set status='discarded' where id=$1`, [m.id]); return 'Not sent: they asked not to be contacted'; }
  if (!p?.email) throw new Permanent('The contact has no email address');
  const prev = await one<Message>(`select * from messages where company_id=$1 and thread_id is not null order by at desc limit 1`, [c.id]);
  const s = await settings();
  if (!isDemo()) await gmailReady(); // fail here, before anything is marked as sending
  if (!(await one(`update messages set status='sending' where id=$1 and status='approved' returning id`, [m.id]))) return 'Already being sent';

  let sent: { id: string; threadId: string };
  if (isDemo()) sent = { id: `demo-out-${m.id}`, threadId: `demo-${c.id}` };
  else try {
    sent = await gmailSend({ fromName: s.senderName, to: p.email, subject: m.subject, body: m.body, threadId: prev?.thread_id, inReplyTo: prev?.rfc_id });
  } catch (e) {
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) { // Gmail refused it, so it definitely did not go out
      await q(`update messages set status='draft' where id=$1`, [m.id]);
      throw new Permanent(`Gmail refused the email, so it is back in drafts. ${e.message}`);
    }
    return unknown(m, `Gmail did not confirm (${(e as Error).message.slice(0, 120)}).`);
  }
  await markSent(m.id, sent);
  return `Sent to ${p.name}`;
}

/** Record a confirmed send. Also used when the Growth Lead confirms an uncertain one. */
export async function markSent(messageId: number, sent: { id: string | null; threadId: string | null }) {
  const m = await message(messageId);
  await tx(async () => {
    await q(`update messages set status='sent', provider_id=$2, thread_id=$3, simulated=$4, at=now() where id=$1`, [m.id, sent.id, sent.threadId, isDemo()]);
    const talking = await one(`select 1 from meetings where company_id=$1 and status='proposing'`, [m.company_id]);
    const c = await company(m.company_id), text = `${isDemo() ? 'Simulated send of' : 'Sent'} the ${LABEL[m.kind]}`;
    if (talking && c.status !== 'meeting_booked') await setStatus(c.id, 'meeting_scheduling', text, 'Outreach');
    else if (m.kind === 'intro' || m.kind === 'follow_up') await setStatus(c.id, 'email_sent', text, 'Outreach');
    else await log('Outreach', text, { companyId: c.id });
    await enqueue('crm.sync', { companyId: c.id }, { companyId: c.id });
  });
}
async function unknown(m: Message, why: string) {
  await q(`update messages set status='send_unknown' where id=$1`, [m.id]);
  await review('send_unknown', 'Check whether an email went out', `${why} Look in your Gmail Sent folder, then say what you found. The app will not send it twice.`, { companyId: m.company_id, messageId: m.id });
  return 'Send not confirmed, waiting for a person';
}

/** When to follow up, when to wait, and when to stop. */
export async function sweepFollowUps(now = new Date()): Promise<string> {
  const s = await settings();
  let due = 0, closed = 0;
  const rows = await q<{ id: number }>(`select id from companies where status in ('email_sent','follow_up_due','replied','interested','meeting_scheduling') and not suppressed and (snooze_until is null or snooze_until <= $1)`, [now]);
  for (const { id } of rows) {
    const c = await company(id), t = await thread(id), last = t.at(-1);
    if (!last || last.direction === 'in' && last.analysis?.intent !== 'out_of_office') continue; // they spoke last, so it's our turn
    if (await one(`select 1 from messages where company_id=$1 and status in ('draft','approved','sending','send_unknown')`, [id])) continue;
    if (await one(`select 1 from reviews where company_id=$1 and resolved_at is null`, [id])) continue;
    const lastTalk = t.findLastIndex((m) => m.direction === 'in' && m.analysis?.intent !== 'out_of_office');
    const attempts = t.slice(lastTalk + 1).filter((m) => m.kind === 'follow_up').length;
    const from = new Date(Math.max(+last.at, +(c.snooze_until ?? 0)));
    const wait = s.followUpDays[Math.min(attempts, s.followUpDays.length - 1)] ?? 5;
    if (c.snooze_until ? now < c.snooze_until : now < addBusinessDays(from, wait)) continue;
    if (attempts >= s.followUpDays.length) {
      await setStatus(id, 'no_response', `No answer after ${attempts} follow-up${attempts === 1 ? '' : 's'}`, 'Reply management');
      await q(`update meetings set status='cancelled' where company_id=$1 and status='proposing'`, [id]);
      closed++;
    } else {
      if (c.snooze_until) await q('update companies set snooze_until=null where id=$1', [id]);
      await setStatus(id, 'follow_up_due', `No answer for ${wait} working days`, 'Reply management');
      await enqueue('outreach.follow_up', { companyId: id, attempt: attempts + 1 }, { companyId: id });
      due++;
    }
  }
  return `${due} follow-ups due, ${closed} closed`;
}

export async function draftFollowUp(companyId: number, attempt: number): Promise<string> {
  const c = await company(companyId), p = await selectedContact(companyId), t = await thread(companyId), s = await settings();
  if (c.status !== 'follow_up_due' || c.suppressed || !p?.email) return 'No longer needed';
  const meeting = await one<{ offered: string[] }>(`select offered from meetings where company_id=$1 and status='proposing'`, [companyId]);
  const text = await writeFollowUp({ name: p.name, company: c.name, attempt, last: attempt >= s.followUpDays.length, offering: (meeting?.offered ?? []).map((x) => fmtSlot(x)), thread: t.map((m) => `${m.direction === 'out' ? 'Us' : 'Them'}: ${m.body}`).join('\n\n') });
  await saveDraft({ companyId, contactId: p.id, kind: 'follow_up', subject: re(t[0]?.subject), body: `Hi ${p.name.split(' ')[0]},\n\n${text.trim()}${sign(s)}`, dedupe: `fu:${companyId}:${t.at(-1)?.id}:${attempt}` });
  return 'Follow-up ready to review';
}
export const re = (s = '') => (/^re:/i.test(s) ? s : `Re: ${s}`);

/** A reply in an open conversation, always left as a draft. */
export async function draftReply(companyId: number, text: string, kind: 'reply' | 'slots', dedupe: string, facts?: unknown) {
  const p = await selectedContact(companyId), t = await thread(companyId), s = await settings();
  if (!p?.email) throw new Permanent('The contact has no email address');
  await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [companyId]);
  const id = await saveDraft({ companyId, contactId: p.id, kind, subject: re(t.at(-1)?.subject ?? t[0]?.subject), body: `Hi ${p.name.split(' ')[0]},\n\n${text.trim()}${sign(s, false)}`, dedupe, facts });
  return id;
}
export async function discard(messageId: number) {
  const m = await message(messageId);
  if (m.status !== 'draft') throw new Permanent('Only drafts can be discarded');
  await q(`update messages set status='discarded' where id=$1`, [messageId]);
  await log('Outreach', `Discarded the ${LABEL[m.kind]} draft`, { companyId: m.company_id, by: 'person' });
  const c = await company(m.company_id);
  if (m.kind === 'intro' && c.status === 'pending_approval') await setStatus(c.id, 'contact_identified', 'Intro draft discarded', 'Outreach', 'person');
}
export async function stopContact(companyId: number, reason: string, agent: string, by: 'agent' | 'person' = 'agent') {
  await tx(async () => {
    await dropDrafts(companyId);
    await q('update companies set suppressed=true where id=$1', [companyId]);
    await q(`update meetings set status='cancelled' where company_id=$1 and status='proposing'`, [companyId]);
    await resolveReviews(companyId, null, reason);
    await setStatus(companyId, 'rejected', reason, agent, by);
  });
}
