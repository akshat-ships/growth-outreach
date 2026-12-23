/**
 * Agents 7 and 8: the reply and booking agent (Session 4).
 * The model reads each reply and chooses the next tool; the code runs it, checks it, and records it in the state object.
 * No person is involved unless the agent escalates. Rules that must hold every time are code, not prompts.
 */
import { createHash } from 'node:crypto';
import { isDemo, NotConnected, Permanent } from '../config';
import { j, one, q, tx, getMeta, setMeta } from '../db';
import { settings } from '../settings';
import { nextStep, readReply, suggestReply, type Obs, type ReplyRead, type StepRead } from '../ai';
import { calendarBusy, calendarCreate, calendarMove, gmailThread, googleAccount, gmailFrom } from '../connectors/google';
import { HttpError } from '../connectors/http';
import { demoBusy } from '../demo/data';
import { stripQuoted } from '../rules/email';
import { bookingUrl, canLink } from '../booking';
import { addBusinessDays, CALL_MINUTES, checkSlot, findSlots, fmtSlot, openSlots, PROBLEM, type Range } from '../rules/slots';
import { company, enqueue, log, message, resolveReviews, review, selectedContact, setStatus, thread } from './memory';
import { agentSend, draftReply, escalate, stopContact } from './outreach';
import { markReply } from './learning';
import { mistake } from './mistakes';
import { quoteIn } from '../rules/domain';
import { REPLY_LABEL } from '../rules/labels';
import { decide } from '../rules/policy';
import { recordError, serviceWorked } from '../errors';

/* ---------- The state object: fixed fields, read before and written after every tool ---------- */
export type State = {
  reply_status: 'no_reply' | 'interested' | 'maybe' | 'not_interested' | 'out_of_office' | 'unclear';
  calendar_checked: boolean; times_proposed: string[]; times_rejected: string[]; reply_round: number;
  meeting_status: 'unscheduled' | 'pending_confirmation' | 'confirmed'; crm_logged: boolean;
  follow_ups: number; agent_emails: number; last_action: string | null; escalated: string | null;
};
export async function getState(companyId: number): Promise<State> {
  await q('insert into agent_state(company_id) values($1) on conflict do nothing', [companyId]);
  return (await one<State>('select * from agent_state where company_id=$1', [companyId]))!;
}
async function setState(companyId: number, patch: Partial<State>) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await q(`update agent_state set ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() where company_id=$1`,
    [companyId, ...keys.map((k) => { const v = (patch as any)[k]; return Array.isArray(v) ? j(v) : v; })]);
}

/* ---------- The tools, described by the four golden rules ---------- */
export const TOOL_DOCS = `- check_calendar(start): Checks whether one exact 30-minute start time is free and allowed (weekday, 10 AM to 6 PM IST, not next to another intro call). Use when they propose or accept a specific time. Don't use to list times, or for dates more than 30 days out. Returns: free / busy with the reason / no-calendar-access.
- find_open_times(start): Finds ${3} open 30-minute times, never repeating any time already offered or turned down. start is optional: a time to search near. Use when they are interested or hesitant and no time is agreed, or their time was busy. Don't use when a time is already free and agreed. Returns: a list of times, or none.
- book_meeting(start): Creates the Google Calendar event with a Meet link and emails them the invite, or moves the booked call. Use only after check_calendar returned free for this same start in this turn, and only for a time they proposed or accepted. Returns: booked / failed.
- send_email(email_kind, body): Sends one email in the thread, to them only. email_kind: reply (answer, persuade), slots (offer the times from the last find_open_times), confirm (after book_meeting). Use at most once per turn, after any calendar work. Returns: sent / held by a guardrail.
- update_crm(note): Records this turn's outcome in HubSpot. Use once, at the end. Returns: logged.
- close_lead(note): Ends the conversation when they decline. Don't use for "not now" or questions. Returns: closed.
- escalate(note): Hands the conversation to the Growth Lead. Use for a question the approved facts can't answer, anything risky, or when unsure. Returns: escalated.
- done(): Ends the turn.`;

/** Session 4's retry table: decided per tool before anything runs. */
export const RETRY: Record<string, { transient: string; permanent: string }> = {
  check_calendar: { transient: 'Retry up to 3 times, then hand to you', permanent: 'Hand to you at once' },
  find_open_times: { transient: 'Retry up to 3 times, then hand to you', permanent: 'Hand to you at once' },
  book_meeting: { transient: 'Retry up to 3 times with the same event id (no duplicates), then hand to you', permanent: 'Stop and hand to you' },
  send_email: { transient: 'Never retried: it might have gone out. You check Gmail', permanent: 'Hand to you at once' },
  update_crm: { transient: 'Retried in the background', permanent: 'Hand to you; nothing else waits on it' },
};
/** Failures already in the error log, so the code that handles them doesn't log them twice. */
const LOGGED = new WeakSet<object>();
async function withRetry<T>(tool: string, companyId: number, fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try { const r = await fn(); if (!isDemo()) await serviceWorked('Google Calendar'); return r; } catch (e) {
      const transient = !(e instanceof Permanent || e instanceof NotConnected) && !(e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429);
      if (!transient || i >= 3) {
        if (!(e instanceof Permanent)) { await recordError(e, { step: 'reply.process', doing: tool.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()), outcome: 'handed', companyId }); LOGGED.add(e as object); }
        throw e;
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

/* ---------- Calendar ---------- */
async function calendar(companyId: number) {
  const s = await settings(), now = new Date(), to = new Date(+now + 30 * 864e5);
  const mine = await one<{ start_at: Date; end_at: Date }>(`select start_at, end_at from meetings where company_id=$1 and status='booked'`, [companyId]);
  let busy: Range[] = isDemo() ? demoBusy(now, to) : await calendarBusy(now, to);
  if (mine) busy = busy.filter((b) => !(+b.start === +new Date(mine.start_at) && +b.end === +new Date(mine.end_at))); // a call being moved doesn't block itself
  const calls = (await q<{ start_at: Date; end_at: Date }>(`select start_at, end_at from meetings where status in ('agreed','booked') and company_id <> $1`, [companyId])).map((m) => ({ start: new Date(m.start_at), end: new Date(m.end_at) }));
  return { busy, calls, gapMinutes: s.gapMinutes, notBefore: new Date(+now + s.leadHours * 36e5), count: s.slotsToOffer, to };
}

/* ---------- Reading the inbox ---------- */
export async function pollReplies(): Promise<string> {
  if (isDemo() || !(await googleAccount())) return 'No inbox to check';
  const threads = await q<{ thread_id: string; company_id: number }>(`select distinct thread_id, company_id from messages where thread_id is not null and not simulated and at > now() - interval '60 days'`);
  const test = (await settings()).testInbox;
  // A demo mailbox run by a bot may mark every answer as automatic. From that one address it isn't an away message.
  const auto = (m: { auto: boolean; from: string }) => m.auto && !(test && m.from.toLowerCase().includes(test));
  let n = 0;
  for (const t of threads) {
    if (await one(`select 1 from messages where company_id=$1 and status='sending'`, [t.company_id])) continue;
    const g = await gmailThread(t.thread_id);
    if (g.lastRfcId) await q(`update messages set rfc_id=$2 where id=(select id from messages where thread_id=$1 order by at desc, id desc limit 1)`, [t.thread_id, g.lastRfcId]);
    for (const m of g.mine) // written by hand in Gmail: still our turn taken
      await q(`insert into messages(company_id,direction,kind,subject,body,status,approved_hash,approved_by,provider_id,thread_id,rfc_id,at) values($1,'out','reply',$2,$3,'sent','written-in-gmail','person',$4,$5,$6,$7) on conflict do nothing`, [t.company_id, m.subject, stripQuoted(m.body), m.id, t.thread_id, m.rfcId, m.at]);
    for (const m of g.incoming) {
      if (/mailer-daemon|postmaster/i.test(m.from)) { await bounced(t.company_id, m.id, t.thread_id, m.body, m.at); continue; }
      if (await receive(t.company_id, { subject: m.subject, body: m.body, providerId: m.id, threadId: t.thread_id, rfcId: m.rfcId, at: m.at, auto: auto(m) })) n++;
    }
  }
  if (test) n += await strays(test);
  return `${n} new replies`;
}
async function bounced(companyId: number, id: string, threadId: string, body: string, at: Date) {
  const r = await one(`insert into messages(company_id,direction,kind,subject,body,status,provider_id,thread_id,at,analysis) values($1,'in','incoming','Delivery failed',$2,'received',$3,$4,$5,$6) on conflict do nothing returning id`, [companyId, body.slice(0, 1000), id, threadId, at, j({ intent: 'bounced', summary: 'The email could not be delivered.', action: 'Choose another address', handled: true })]);
  if (!r) return;
  const p = await selectedContact(companyId);
  await q(`update contacts set email_status='invalid' where company_id=$1 and selected`, [companyId]);
  await mistake(companyId, 'bounce', `${p?.email ?? 'The address'} bounced`, 'Marked invalid; it will not be used again.');
  await escalate(companyId, 'contact', 'An email bounced', 'The address does not accept mail. Enter another one or choose someone else.');
}
/** Answers from the test inbox that came as new emails instead of in our thread: matched by what they answer, then by the company named. */
async function strays(test: string): Promise<number> {
  const open = await q<{ company_id: number; name: string; since: Date }>(`select m.company_id, c.name, min(m.at) since from messages m join companies c on c.id=m.company_id where m.direction='out' and m.status='sent' and not m.simulated and lower(m.sent_to)=lower($1) group by 1, 2`, [test]);
  if (!open.length) return 0;
  const first = Math.min(...open.map((o) => +new Date(o.since)));
  const found = await gmailFrom(test, async (ids) => new Set((await q<{ id: string }>('select provider_id id from messages where provider_id = any($1) union select id from mail_seen where id = any($1)', [ids])).map((r) => r.id)));
  let n = 0; const lost: Unmatched[] = [];
  for (const m of found.filter((x) => +x.at > first)) {
    const byRef = m.refs.length ? await q<{ company_id: number }>('select distinct company_id from messages where rfc_id = any($1)', [m.refs]) : [];
    const named = (t: string) => open.filter((o) => +m.at > +new Date(o.since) && new RegExp(`(^|[^\\p{L}\\p{N}])${o.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(t));
    const hit = byRef.length === 1 ? byRef[0] : [named(m.subject), named(m.body)].find((x) => x.length === 1)?.[0] ?? (open.length === 1 ? open[0] : null);
    if (!hit) { lost.push({ id: m.id, threadId: m.threadId, rfcId: m.rfcId, subject: m.subject, body: m.body.slice(0, 5000), at: m.at.toISOString() }); continue; }
    if (await receive(hit.company_id, { subject: m.subject, body: m.body, providerId: m.id, threadId: m.threadId, rfcId: m.rfcId, at: m.at })) n++;
  }
  await setMeta('unmatched', lost);
  return n;
}
export type Unmatched = { id: string; threadId: string; rfcId: string | null; subject: string; body: string; at: string };
/** A person says which conversation it belongs to, or that it isn't one. */
export async function matchReply(id: string, companyId: number | null) {
  const all = (await getMeta<Unmatched[]>('unmatched')) ?? [], m = all.find((x) => x.id === id);
  if (!m) return;
  if (companyId) await receive(companyId, { subject: m.subject, body: m.body, providerId: m.id, threadId: m.threadId, rfcId: m.rfcId, at: new Date(m.at) });
  else await q('insert into mail_seen(id) values($1) on conflict do nothing', [id]);
  await setMeta('unmatched', all.filter((x) => x.id !== id));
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

const STATUS_OF: Record<ReplyRead['intent'], State['reply_status']> = {
  interested: 'interested', accepts_time: 'interested', suggests_time: 'interested', declines_times: 'interested',
  maybe: 'maybe', question: 'maybe', not_interested: 'not_interested', unsubscribe: 'not_interested', out_of_office: 'out_of_office', unclear: 'unclear',
};
const MAX_STEPS = 8;

/** One turn of the agent, for one incoming reply. */
export async function handleReply(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (m.analysis?.handled) return 'Already handled';
  const id = m.company_id, c = await company(id), s = await settings(), p = await selectedContact(id), t = await thread(id);
  let st = await getState(id);
  const booked = await one<{ start_at: Date; event_id: string | null }>(`select * from meetings where company_id=$1 and status='booked'`, [id]);
  const read = m.analysis?.intent ? (m.analysis as ReplyRead) : await readReply({
    text: m.body, subject: m.subject, auto: !!m.facts?.auto, offered: st.times_proposed.map((x) => fmtSlot(x)), now: new Date(m.at), booked: booked ? fmtSlot(booked.start_at) : null,
    thread: t.filter((x) => x.id !== m.id).slice(-6).map((x) => `${x.direction === 'out' ? 'Us' : 'Them'}: ${x.body}`).join('\n\n'),
  });
  if (!m.analysis?.intent) {
    if (read.quote && !quoteIn(read.quote, m.body)) read.quote = null; // only their real words are shown as theirs
    await q('update messages set analysis=$2 where id=$1', [m.id, j(read)]); // shown on the Live page while the agent works, and not read twice on a retry
    await log('Reply management', `Read their reply: ${REPLY_LABEL[read.intent]}`, { companyId: id });
  }
  const actions: string[] = [];
  const finish = async (summary: string, human = false) => {
    await q('update messages set analysis=$2 where id=$1', [m.id, j({ ...read, actions, action: summary, human, handled: true })]);
    await log('Reply management', summary, { companyId: id });
    return summary;
  };
  await setState(id, { reply_status: STATUS_OF[read.intent], reply_round: st.reply_round + (read.intent === 'out_of_office' ? 0 : 1) });
  st = await getState(id);

  // Rules that must be right every time are code, decided before the model chooses anything.
  if (read.intent === 'out_of_office') {
    const back = read.return_date && !isNaN(+new Date(read.return_date)) ? new Date(`${read.return_date}T00:00:00+05:30`) : null;
    const until = back && back > new Date() ? addBusinessDays(back, 1) : addBusinessDays(new Date(), s.oooDefaultDays);
    await q('update companies set snooze_until=$2 where id=$1', [id, until]);
    if (read.other_contact) await review('alt_contact', `${c.name} named someone else`, `${read.other_contact} was given while ${p?.name ?? 'your contact'} is away. Nothing goes to them unless you decide.`, { companyId: id, messageId: m.id });
    return finish(`Chose not to reply: they are away. Waiting until ${fmtSlot(until).split(',')[0]} before following up.`);
  }
  if (c.suppressed || c.status === 'rejected') { await review('closed_reply', `${c.name} wrote again after declining`, read.summary, { companyId: id, messageId: m.id }); return finish('Chose not to reply: they declined earlier. Read it and decide whether to reopen.', true); }
  if (c.status !== 'meeting_booked') await setStatus(id, 'replied', 'They replied', 'Reply management');
  await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]); // drafts written before this reply are out of date
  await resolveReviews(id, ['maybe', 'question', 'ambiguous'], 'They wrote again'); // so are questions to you about the last one

  const plan = decide(read, { sureAt: s.sureAt / 100, answerQuestions: s.answerQuestions, booked: !!booked });
  Object.assign(read, { act: plan.act, why: plan.why });
  if (plan.act === 'drop') {
    await markReply(id, 'negative');
    await mistake(id, 'bad_reply', `${c.name} said no`, m.body.slice(0, 500), { objection: read.objection });
    await stopContact(id, read.intent === 'unsubscribe' ? 'Asked not to be contacted again' : 'Declined', 'Reply management');
    actions.push('close_lead');
    await enqueue('crm.sync', { companyId: id }, { companyId: id });
    return finish('Chose not to reply: they said no. No more emails will be sent.');
  }
  const context = (await q(`select claim, quote from evidence where company_id=$1 order by strength desc limit 5`, [id])).map((e) => `${e.claim} ("${e.quote}")`);
  const chat = t.slice(-6).map((x) => `${x.direction === 'out' ? 'Us' : 'Them'}: ${x.body}`).join('\n\n');
  if (plan.act === 'ask_you') {
    // A person decides, but starts from a written answer rather than a blank page.
    let suggested = false;
    try {
      const text = await suggestReply({ read, person: `${p?.name}, ${p?.title}`, company: c.name, thread: chat, productFacts: s.productFacts, evidence: context });
      suggested = !!(await draftReply(id, text, `suggest:${m.id}`, { suggested: true, turn: m.id }));
    } catch (e) { await recordError(e, { step: 'reply.process', doing: 'Drafting a suggested reply', outcome: 'skipped', companyId: id }); }
    await escalate(id, read.intent === 'maybe' ? 'maybe' : read.intent === 'question' ? 'question' : 'ambiguous', `${c.name}: ${REPLY_LABEL[read.intent].toLowerCase()}, your call`,
      `${read.summary} ${plan.why}.${suggested ? ' A reply is drafted for you to approve or change.' : ''}`, { suggested, ...(read.time ? { time: read.time } : {}) });
    return finish(`Did not reply. Asked you first: ${plan.why.replace(/^./, (x) => x.toLowerCase())}.`, true);
  }
  if (plan.act === 'noted') return finish('Chose not to reply: the call is already booked.');
  if (!s.autonomous) { await escalate(id, 'ambiguous', `${c.name} replied`, `${read.summary} The agent is switched off, so this is yours.`); return finish('Did not reply: the agent is off. Handed to you.', true); }
  if (st.agent_emails >= s.maxAgentEmails && !booked) { await escalate(id, 'stalled', `${c.name}: no booking after ${st.agent_emails} replies`, 'The conversation is going round without a call. Take it from here.'); return finish('Did not reply. Handed to you: too many rounds without a booking.', true); }
  if (st.reply_round > s.maxRounds && !booked) { await escalate(id, 'stalled', `${c.name}: ${st.reply_round - 1} rounds without agreeing a time`, 'Take it from here.'); return finish('Did not reply: the round limit was reached. Handed to you.', true); }
  if (['interested', 'accepts_time', 'suggests_time'].includes(read.intent)) await markReply(id, 'positive');
  if (read.intent === 'declines_times') await setState(id, { times_rejected: [...st.times_rejected, ...st.times_proposed], times_proposed: [] });
  if (c.status === 'replied' && ['interested', 'accepts_time', 'suggests_time', 'declines_times'].includes(read.intent)) await setStatus(id, 'interested', read.summary, 'Reply management');

  const requested = read.intent === 'accepts_time' ? st.times_proposed[(read.slot ?? 0) - 1] ?? null : read.intent === 'suggests_time' ? read.time : null;
  // A time they accepted or proposed is booked by code, not by the model choosing tools: it must be right every time.
  if (requested && ['accepts_time', 'suggests_time'].includes(read.intent)) {
    const settled = await settleTime(id, new Date(requested), st, m.id);
    actions.push(...settled.actions);
    if (settled.done) return finish(settled.summary, settled.human);
  }
  // A plain yes, or a no to every time offered, needs times and nothing else, so code sends them at once.
  if (plan.act === 'new_slots' || (plan.act === 'slots' && !read.questions.length)) {
    const r = await sendTimes(id, plan.act === 'slots' ? 'Great, happy to set that up.' : 'No problem.', await getState(id), m.id);
    actions.push(...r.actions);
    return finish(r.summary, r.human);
  }
  const obs: Obs[] = [];
  let sent = false, lastTimes: Date[] = [], lastCheck: { start: string; free: boolean } | null = null, bookedNow: Booked | null = null, invalid = 0, ended: string | null = null;

  for (let step = 0; step < MAX_STEPS && !ended; step++) {
    st = await getState(id);
    const call: StepRead = await nextStep({
      state: { ...st, requested_time: requested, offered_times: st.times_proposed }, read, observations: obs, company: c.name, person: `${p?.name}, ${p?.title}`,
      productFacts: s.productFacts, evidence: context, tools: TOOL_DOCS, booked: booked ? fmtSlot(booked.start_at) : null,
      thread: chat,
    });
    const no = (why: string) => { invalid++; obs.push({ tool: call.tool, result: `Not allowed: ${why}` }); };
    actions.push(call.tool);
    try {
      switch (call.tool) {
        case 'check_calendar': {
          const start = call.start ? new Date(call.start) : null;
          if (!start || isNaN(+start)) { no('give an exact start time'); break; }
          if (+start > Date.now() + 30 * 864e5) { obs.push({ tool: 'check_calendar', result: 'busy: more than 30 days out, not bookable yet', data: { start: start.toISOString(), free: false, why: 'That date is too far out for us to book yet.' } }); lastCheck = { start: start.toISOString(), free: false }; break; }
          const cal = await withRetry('check_calendar', id, () => calendar(id));
          const problem = checkSlot(start, cal);
          lastCheck = { start: start.toISOString(), free: !problem };
          await setState(id, { calendar_checked: true });
          obs.push({ tool: 'check_calendar', result: problem ? `busy: ${PROBLEM[problem]}` : `free: ${fmtSlot(start)}`, data: { start: start.toISOString(), free: !problem, why: problem ? `${fmtSlot(start).split(' (')[0]} doesn't work: ${PROBLEM[problem]}.` : null } });
          break;
        }
        case 'find_open_times': {
          const cal = await withRetry('find_open_times', id, () => calendar(id));
          const used = new Set([...st.times_proposed, ...st.times_rejected].map((x) => +new Date(x)));
          const near = call.start && !isNaN(+new Date(call.start)) ? new Date(call.start) : undefined;
          lastTimes = findSlots({ ...cal, count: cal.count + used.size, near }).filter((x) => !used.has(+x)).slice(0, cal.count);
          await setState(id, { calendar_checked: true });
          obs.push({ tool: 'find_open_times', result: lastTimes.length ? lastTimes.map((x) => fmtSlot(x)).join('; ') : 'none', data: { times: lastTimes.map((x) => fmtSlot(x)) } });
          break;
        }
        case 'book_meeting': {
          const start = call.start ? new Date(call.start) : null;
          if (!start || !lastCheck || +new Date(lastCheck.start) !== +start || !lastCheck.free) { no('check_calendar must return free for this exact time first'); break; }
          if (!requested || +new Date(requested) !== +start) { no('they have not proposed or accepted this time'); break; }
          bookedNow = await book(id, start);
          await setState(id, { meeting_status: 'confirmed', times_proposed: [] });
          obs.push({ tool: 'book_meeting', result: `booked: ${bookedNow.when}`, data: { ok: true, ...bookedNow } });
          break;
        }
        case 'send_email': {
          if (sent) { no('one email per turn'); break; }
          const kind = call.email_kind ?? 'reply';
          let body = (call.body ?? '').trim();
          if (kind === 'slots') {
            if (!lastTimes.length) { no('call find_open_times first'); break; }
            body = slotsText(body, lastTimes);
            await setState(id, { times_proposed: lastTimes.map((x) => x.toISOString()) });
          } else if (kind === 'confirm') {
            if (!bookedNow) { no('book_meeting first'); break; }
            body = confirmText(bookedNow);
          } else if (!body) { no('write the body'); break; }
          const sentId = await agentSend(id, kind, body, { tool: 'send_email', turn: m.id, ...(kind === 'slots' ? { slots: isos(lastTimes) } : kind === 'confirm' ? { meeting: bookedNow } : {}) });
          sent = true;
          await setState(id, { agent_emails: st.agent_emails + 1, last_action: kind });
          obs.push({ tool: 'send_email', result: sentId ? 'sent' : 'held by a guardrail' });
          // One email per turn, so nothing is left to choose. Logging it in code saves two more model calls before the email goes.
          await enqueue('crm.sync', { companyId: id }, { companyId: id });
          await setState(id, { crm_logged: true });
          actions.push('update_crm');
          ended = 'Done.';
          break;
        }
        case 'update_crm':
          await enqueue('crm.sync', { companyId: id }, { companyId: id });
          await setState(id, { crm_logged: true });
          obs.push({ tool: 'update_crm', result: 'logged' });
          break;
        case 'close_lead':
          if (read.intent !== 'not_interested') { no('only when they decline'); break; }
          await stopContact(id, 'Declined', 'Reply management'); ended = 'Closed.'; break;
        case 'escalate':
          await escalate(id, read.intent === 'question' ? 'question' : 'ambiguous', `${c.name} needs you`, `${read.summary} ${call.note ?? call.reason}`);
          ended = 'Handed to you.'; break;
        case 'done': ended = 'Done.'; break;
      }
    } catch (e: any) {
      obs.push({ tool: call.tool, result: `failed: ${e.message}`, data: { ok: false } });
      if (!LOGGED.has(e) && !(e instanceof Permanent)) await recordError(e, { step: 'reply.process', doing: 'Answering a reply', outcome: 'handed', companyId: id });
      await escalate(id, 'failed', `${call.tool.replace('_', ' ')} failed for ${c.name}`, `${e.message}. ${RETRY[call.tool]?.permanent ?? ''}`);
      return finish(`Stopped: ${call.tool} failed, handed to you.`, true);
    }
    if (invalid >= 3) break;
  }
  // Safety net: a booked call is always confirmed, and a turn never ends without either a reply or a person.
  if (bookedNow && !sent) { await agentSend(id, 'confirm', confirmText(bookedNow), { safety: true, turn: m.id, meeting: bookedNow }); sent = true; }
  if (!sent && !ended?.startsWith('Handed') && !ended?.startsWith('Closed')) {
    await escalate(id, 'ambiguous', `The agent did not answer ${c.name}`, `${read.summary} It ended its turn without replying, so this is yours.`, requested ? { time: requested } : undefined);
    return finish('Did not reply. Handed to you: the agent could not settle on a reply.', true);
  }
  if (!st.crm_logged || !actions.includes('update_crm')) await enqueue('crm.sync', { companyId: id }, { companyId: id });
  return finish(ended?.startsWith('Handed') ? (sent ? 'Replied, and handed the rest to you.' : 'Did not reply. Handed to you.') : bookedNow ? `Booked for ${bookedNow.when}.` : 'Replied.', !!ended?.startsWith('Handed'));
}

export type Booked = { when: string; start: string; meet: string | null; same: boolean };
const isos = (d: Date[]) => d.map((x) => x.toISOString());
/** The words around offered times. The email shows each time as a button, so the words fit both pressing one and replying. */
const slotsText = (lead: string, times: Date[], close = "Pick whichever suits you. If none do, reply with a time that's better.") =>
  `${lead ? lead + '\n\n' : ''}Here are some times for a 30-minute call:\n\n${times.map((x) => `- ${fmtSlot(x)}`).join('\n')}\n\n${close}`;
const confirmText = (b: Booked) =>
  `You're booked for ${b.when}, for 30 minutes. The Google Calendar invite with the Meet link is on its way. Talk then.`;

/** Offer open times they haven't seen yet. */
async function sendTimes(id: number, lead: string, st: State, turn: number): Promise<{ summary: string; human: boolean; actions: string[] }> {
  const c = await company(id);
  try {
    const cal = await withRetry('find_open_times', id, () => calendar(id)), used = new Set([...st.times_proposed, ...st.times_rejected].map((x) => +new Date(x)));
    const times = findSlots({ ...cal, count: cal.count + used.size }).filter((x) => !used.has(+x)).slice(0, cal.count);
    await setState(id, { calendar_checked: true });
    if (!times.length) { await escalate(id, 'stalled', `No open times for ${c.name}`, 'They want to talk, but the calendar has no open 30-minute times left to offer in the next 30 days.'); return { summary: 'Did not reply. Handed to you: no open times.', human: true, actions: ['find_open_times'] }; }
    await setState(id, { times_proposed: isos(times) });
    await agentSend(id, 'slots', slotsText(lead, times), { tool: 'code', turn, slots: isos(times) });
    await setState(id, { agent_emails: st.agent_emails + 1, last_action: 'slots', crm_logged: true });
    await enqueue('crm.sync', { companyId: id }, { companyId: id });
    return { summary: `Sent ${times.length} times to choose from.`, human: false, actions: ['find_open_times', 'send_email', 'update_crm'] };
  } catch (e: any) {
    if (!LOGGED.has(e) && !(e instanceof Permanent)) await recordError(e, { step: 'reply.process', doing: 'Offering times', outcome: 'handed', companyId: id });
    await escalate(id, 'failed', `Couldn't offer times to ${c.name}`, `They want to talk. ${e.message}`);
    return { summary: 'Did not reply. Handed to you: the calendar could not be read.', human: true, actions: ['find_open_times'] };
  }
}
/**
 * They named a time: check it, and either book it and confirm, or offer the nearest open times.
 * Returns done=false only when the time can't be used at all, so the model takes the turn.
 */
export async function settleTime(id: number, start: Date, st: State, turn: number): Promise<{ done: boolean; summary: string; human: boolean; actions: string[] }> {
  const actions: string[] = [], c = await company(id);
  if (isNaN(+start)) return { done: false, summary: '', human: false, actions };
  try {
    const cal = await withRetry('check_calendar', id, () => calendar(id));
    actions.push('check_calendar');
    await setState(id, { calendar_checked: true });
    const tooFar = +start > Date.now() + 30 * 864e5, problem = tooFar ? null : checkSlot(start, cal);
    if (!tooFar && !problem) {
      const b = await book(id, start);
      actions.push('book_meeting', 'send_email', 'update_crm');
      await setState(id, { meeting_status: 'confirmed', times_proposed: [] });
      await agentSend(id, 'confirm', confirmText(b), { tool: 'code', turn, meeting: b });
      await setState(id, { agent_emails: st.agent_emails + 1, last_action: 'confirm', crm_logged: true });
      await enqueue('crm.sync', { companyId: id }, { companyId: id });
      return { done: true, summary: `Booked for ${b.when}.`, human: false, actions };
    }
    const used = new Set([...st.times_proposed, ...st.times_rejected].map((x) => +new Date(x)));
    const times = findSlots({ ...cal, count: cal.count + used.size, near: tooFar ? undefined : start }).filter((x) => !used.has(+x)).slice(0, cal.count);
    if (!times.length) { await escalate(id, 'stalled', `No open times for ${c.name}`, `They asked for ${fmtSlot(start)}, which doesn't work, and the calendar has no open 30-minute times in the next 30 days.`); return { done: true, summary: 'Handed to you: no open times.', human: true, actions }; }
    const why = tooFar ? 'is further out than I can book right now' : `doesn't work on my side (${PROBLEM[problem!]})`;
    actions.push('find_open_times', 'send_email');
    await setState(id, { times_proposed: times.map((x) => x.toISOString()), times_rejected: [...st.times_rejected, start.toISOString()] });
    await agentSend(id, 'slots', slotsText(`${fmtSlot(start).split(' (')[0]} ${why}.`, times), { tool: 'code', turn, slots: isos(times) });
    await setState(id, { agent_emails: st.agent_emails + 1, last_action: 'slots' });
    return { done: true, summary: 'That time was taken. Offered the nearest open times.', human: false, actions };
  } catch (e: any) {
    if (!LOGGED.has(e) && !(e instanceof Permanent)) await recordError(e, { step: 'reply.process', doing: 'Booking a call', outcome: 'handed', companyId: id });
    await escalate(id, 'failed', `Booking failed for ${c.name}`, `${e.message}. ${RETRY.book_meeting?.permanent ?? ''}`, { time: start.toISOString() });
    return { done: true, summary: 'Stopped: booking failed, handed to you.', human: true, actions };
  }
}

/** Book, or move, the call. Rules are checked again here, then by the database itself. */
export async function book(companyId: number, start: Date): Promise<Booked> {
  const c = await company(companyId), p = await selectedContact(companyId), s = await settings();
  if (!p?.email) throw new Permanent('The contact has no email address');
  const now = await one<any>(`select * from meetings where company_id=$1 and status='booked'`, [companyId]);
  if (now && +new Date(now.start_at) === +start) return { when: fmtSlot(start), start: start.toISOString(), meet: now.meet_link, same: true }; // pressed twice
  const problem = checkSlot(start, await calendar(companyId));
  if (problem) throw new Permanent(`${fmtSlot(start)} can no longer be booked: ${PROBLEM[problem]}`);
  const end = new Date(+start + CALL_MINUTES * 60000), block = new Date(+end + Math.max(1, s.gapMinutes) * 60000);
  const existing = await one<any>(`select * from meetings where company_id=$1 and status in ('agreed','booked')`, [companyId]);
  let m: any;
  try {
    m = await tx(async () => existing
      ? one(`update meetings set start_at=$2, end_at=$3, block_until=$4, status=case when status='booked' then 'booked' else 'agreed' end where id=$1 returning *`, [existing.id, start, end, block])
      : one(`insert into meetings(company_id,contact_id,status,start_at,end_at,block_until) values($1,$2,'agreed',$3,$4,$5)
             on conflict (company_id) where status <> 'cancelled' do update set status='agreed', start_at=$3, end_at=$4, block_until=$5 returning *`, [companyId, p.id, start, end, block]));
  } catch (e: any) {
    if (e.code === '23P01') throw new Permanent('Another introductory call was just booked too close to that time');
    throw e;
  }
  const eid = m.event_id ?? 'gops' + createHash('sha256').update(`${c.domain}|${m.id}`).digest('hex').slice(0, 28);
  let ev: { id: string; link: string | null; meet: string | null };
  try { ev = isDemo() ? { id: eid, link: null, meet: null }
    : await withRetry('book_meeting', companyId, () => (existing?.event_id ? calendarMove(existing.event_id, start, end) : calendarCreate({ id: eid, start, end, attendee: s.testInbox || p.email!,
      title: `${c.name} and Sprinto: introductory call`, description: `A 30-minute introduction between ${p.name} (${p.title}, ${c.name}) and ${s.senderName} (${s.senderTitle}).${canLink() ? `\n\nNeed another time? ${bookingUrl(c.id, p.id)}` : ''}` })));
  } catch (e) {
    // Our record must never say something Google doesn't: put a moved call back, and drop a new one Google refused.
    if (existing?.status === 'booked') await q(`update meetings set start_at=$2, end_at=$3, block_until=$4 where id=$1`, [m.id, existing.start_at, existing.end_at, existing.block_until]);
    else if (e instanceof NotConnected || (e instanceof HttpError && e.status < 500)) await q(`update meetings set status='cancelled' where id=$1`, [m.id]);
    throw e;
  }
  await tx(async () => {
    await q(`update meetings set status='booked', event_id=$2, event_link=$3, meet_link=$4, simulated=$5 where id=$1`, [m.id, ev.id, ev.link, ev.meet, isDemo()]);
    if (!['meeting_scheduling', 'meeting_booked'].includes(c.status)) await setStatus(c.id, 'meeting_scheduling', 'Time agreed', 'Scheduling');
    await setStatus(c.id, 'meeting_booked', `${existing ? 'Moved to' : isDemo() ? 'Simulated booking for' : 'Booked and invited for'} ${fmtSlot(start)}`, 'Scheduling');
    await resolveReviews(c.id, ['ambiguous', 'stalled', 'maybe', 'question'], 'Booked');
  });
  return { when: fmtSlot(start), start: start.toISOString(), meet: ev.meet, same: false };
}

/* ---------- The booking page: the prospect picks a time themselves ---------- */
export async function openTimes(companyId: number): Promise<Date[]> {
  return openSlots(await withRetry('find_open_times', companyId, () => calendar(companyId)));
}
export const MAX_WEB_CHANGES = 5;
/** Someone pressed a time on the booking page. Same rules, same calendar check and same records as a time agreed by email. */
export async function pickTime(companyId: number, start: Date): Promise<Booked> {
  const c = await company(companyId), st = await getState(companyId);
  if (c.suppressed) throw new Permanent('This link no longer works');
  if (isNaN(+start) || +start > Date.now() + 30 * 864e5) throw new Permanent('That time is not open for booking');
  const changes = (await one<{ n: number }>(`select count(*)::int n from activity where company_id=$1 and agent='Booking page'`, [companyId]))!.n;
  if (changes > MAX_WEB_CHANGES) throw new Permanent('This call has been moved several times. Please reply to the email instead');
  const had = await one(`select 1 from meetings where company_id=$1 and status='booked'`, [companyId]);
  const b = await book(companyId, start);
  if (b.same) return b;
  await log('Booking page', `They ${had ? 'moved the call to' : 'picked'} ${b.when} on the booking page`, { companyId });
  await setState(companyId, { reply_status: 'interested', calendar_checked: true, meeting_status: 'confirmed', times_proposed: [], last_action: 'confirm', crm_logged: true });
  if (!had) await markReply(companyId, 'positive');
  await resolveReviews(companyId, null, 'They booked a time');
  await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [companyId]); // written before they booked
  await agentSend(companyId, 'confirm', confirmText(b), { tool: 'booking_page', meeting: b, attempt: `web${changes}` });
  await setState(companyId, { agent_emails: st.agent_emails + 1 });
  await enqueue('crm.sync', { companyId: c.id }, { companyId: c.id });
  return b;
}

/** When a person reads a reply as interested, the agent picks it up from there and offers times. */
export async function offerTimes(companyId: number, lead = 'Thanks for getting back to me.'): Promise<string> {
  const st = await getState(companyId), cal = await calendar(companyId);
  const used = new Set([...st.times_proposed, ...st.times_rejected].map((x) => +new Date(x)));
  const times = findSlots({ ...cal, count: cal.count + used.size }).filter((x) => !used.has(+x)).slice(0, cal.count);
  if (!times.length) throw new Permanent('No open 30-minute times in the next 30 days');
  const c = await company(companyId);
  if (!['interested', 'meeting_scheduling', 'meeting_booked'].includes(c.status)) await setStatus(companyId, 'interested', 'You read the reply as interested', 'You', 'person');
  await setState(companyId, { reply_status: 'interested', calendar_checked: true, times_proposed: times.map((x) => x.toISOString()), escalated: null });
  await agentSend(companyId, 'slots', slotsText(lead, times), { by: 'person', slots: isos(times) });
  return `${times.length} times offered`;
}
