/**
 * Agent 6, Outreach.
 * The first email is drafted and waits for the Growth Lead: approve, edit, or reject (Session 3's human gate).
 * Everything after it (follow-ups, replies, times, confirmations) is sent by the agent on its own,
 * through the same guarded door, unless autonomous mode is switched off.
 */
import { isDemo, Permanent } from '../config';
import { j, one, q, tx } from '../db';
import { settings, type Settings } from '../settings';
import { writeFollowUp, writeIntro, type DraftInput } from '../ai';
import { gmailReady, gmailSend } from '../connectors/google';
import { HttpError } from '../connectors/http';
import { compose } from '../booking';
import { checkDraft, hashOf, words, type Check } from '../rules/email';
import { addBusinessDays, fmtSlot } from '../rules/slots';
import { company, dropDrafts, enqueue, log, message, resolveReviews, review, saveDraft, selectedContact, setStatus, thread, type Message } from './memory';
import { retrieve, situationOf } from './learning';
import { mistake } from './mistakes';
import { recordError } from '../errors';

export const LABEL: Record<string, string> = { intro: 'first email', follow_up: 'follow-up', reply: 'reply', slots: 'call times', confirm: 'booking confirmation', incoming: 'reply' };
const sign = (s: Settings, optOut = true) => `\n\n--\n${s.senderName}\n${s.senderTitle}${optOut && s.optOut ? `\n\n${s.optOut}` : ''}`;
export const re = (s = '') => (/^re:/i.test(s) ? s : `Re: ${s}`);
export const MAX_CTA = 14, MAX_WORDS = 110;

export async function writingRules() {
  const r = await q<{ kind: 'instruction' | 'avoid'; text: string }>(`select kind, text from rules where on_ order by id`);
  return { instructions: r.filter((x) => x.kind === 'instruction').map((x) => x.text), avoid: r.filter((x) => x.kind === 'avoid').map((x) => x.text) };
}

/* ---------- The first email: drafted, then a person decides ---------- */

export async function draftIntro(companyId: number): Promise<string> {
  const c = await company(companyId), p = await selectedContact(companyId);
  if (c.suppressed || !p?.email) return 'Skipped: no contact with an email';
  const prior = await q<Message>(`select * from messages where company_id=$1 and kind='intro'`, [companyId]);
  if (prior.some((m) => !['discarded', 'rejected'].includes(m.status))) return 'A first email already exists';
  const ev = await q(`select id, signal, claim, quote, job_title, source from evidence where company_id=$1 and basis <> 'inferred' order by strength desc, id limit 10`, [companyId]);
  if (!ev.length) throw new Permanent('There is no verified evidence to base an email on');
  const s = await settings(), w = await writingRules();
  const sit = situationOf(c, p, ev);
  const examples = await retrieve(sit);
  const input: DraftInput = { company: c, contact: { name: p.name, title: p.title, research: p.research }, evidence: ev, rules: [...w.instructions, ...w.avoid.map((a) => `Never write "${a}".`)], examples, productFacts: s.productFacts, fix: [] };

  let d = await writeIntro(input), checks: Check[] = [], body = '';
  for (let round = 0; ; round++) {
    body = `${d.greeting}\n\n${d.opening}\n\n${d.challenge}\n\n${d.value} ${d.ask}`.trim() + sign(s);
    checks = checkDraft(body, { maxCta: MAX_CTA, maxWords: MAX_WORDS, avoid: w.avoid, anchors: [c.name, p.name.split(' ')[0], ...ev.map((e) => e.job_title ?? '')] });
    if (round === 1 || checks.every((x) => x.ok)) break;
    d = await writeIntro({ ...input, fix: checks.filter((x) => !x.ok).map((x) => x.label) });
  }
  const subject = d.subject.toLowerCase().includes(c.name.toLowerCase()) ? d.subject : `${c.name} - ${d.subject}`; // always names the company
  await tx(async () => {
    const id = await saveDraft({ companyId, contactId: p.id, kind: 'intro', subject, body, dedupe: `intro:${companyId}:${prior.length}`,
      facts: { evidence: d.evidence_used.filter((i) => ev.some((e) => e.id === i)), checks, examples: examples.map((x) => x.id), situation: sit } });
    if (id && c.status !== 'pending_approval') await setStatus(companyId, 'pending_approval', `First email to ${p.name} is ready for you`, 'Outreach');
  });
  return 'Draft ready';
}

/** Approve, with or without edits. The exact text approved is what is sent, and the edit is captured. */
export async function approve(messageId: number, subject: string, body: string) {
  subject = subject.trim(); body = body.replace(/\r\n/g, '\n').trim();
  if (!subject || !body) throw new Permanent('The subject and body cannot be empty');
  await tx(async () => {
    const m = await one<Message>('select * from messages where id=$1 for update', [messageId]);
    if (m?.status !== 'draft') throw new Permanent('This email is no longer waiting for approval');
    const c = await company(m.company_id), p = await selectedContact(m.company_id);
    if (c.suppressed) throw new Permanent(`${c.name} asked not to be contacted`);
    if (!p?.email || p.id !== m.contact_id) throw new Permanent('The contact changed since this was written. Reject it and a new one is written');
    await q(`update messages set subject=$2, body=$3, status='approved', approved_hash=$4, approved_at=now(), approved_by='person' where id=$1`, [messageId, subject, body, hashOf(subject, body)]);
    await log('Outreach', `You approved the ${LABEL[m.kind]} to ${p.name}${m.ai_body && m.ai_body !== body ? ', with edits' : ''}`, { companyId: c.id, by: 'person' });
    await enqueue('outreach.send', { messageId }, { companyId: c.id });
    if (m.ai_body) await enqueue('learning.capture', { messageId }, { companyId: c.id });
    if (m.kind !== 'intro') { // you answered them, so the question to you is settled and follow-ups can run again
      await resolveReviews(c.id, ['maybe', 'question', 'ambiguous', 'stalled', 'guardrail'], 'You approved a reply');
      if (c.status === 'needs_review') await setStatus(c.id, 'replied', 'You answered them', 'You', 'person');
    }
  });
}

/** Reject: nothing is sent, the reason becomes a correction, and a new draft is written that has seen it. */
export async function reject(messageId: number, reason: string) {
  await tx(async () => {
    const m = await one<Message>('select * from messages where id=$1 for update', [messageId]);
    if (m?.status !== 'draft') throw new Permanent('This email is no longer waiting for approval');
    await q(`update messages set status='rejected', facts = coalesce(facts,'{}') || $2 where id=$1`, [messageId, j({ rejected_because: reason })]);
    const c = await company(m.company_id);
    await mistake(c.id, 'rejected_draft', `Rejected the ${LABEL[m.kind]} to ${c.name}`, reason || 'No reason given');
    await log('Outreach', `You rejected the ${LABEL[m.kind]}${reason ? `: ${reason}` : ''}`, { companyId: c.id, by: 'person' });
    if (m.kind === 'intro' && c.status === 'pending_approval') await setStatus(c.id, 'contact_identified', 'First email rejected, writing a new one', 'Outreach', 'person');
    await enqueue('learning.capture', { messageId }, { companyId: c.id }); // a new draft is written once the rejection is captured
  });
}

/* ---------- Everything after the first email: the agent sends on its own, through guardrails ---------- */

const BLOCK: [RegExp, string][] = [
  [/https?:\/\/|www\./i, 'contains a link'], [/[$₹€£]\s?\d|\b\d+\s?(usd|inr|dollars|rupees)\b/i, 'mentions money'], [/\b(discount|free trial|guarantee\w*|pricing|price)\b/i, 'talks about price or guarantees'],
  [/\d+\s?%/, 'quotes a percentage'], [/[{}[\]]|\bTODO\b|\bplaceholder\b/i, 'contains a placeholder'],
];
export function guard(body: string, avoid: string[]): string | null {
  if (!body.trim()) return 'is empty';
  if (words(body) > 180) return 'is too long';
  for (const [re, why] of BLOCK) if (re.test(body)) return why;
  const hit = avoid.find((a) => body.toLowerCase().includes(a.toLowerCase()));
  return hit ? `uses "${hit}", which is on your avoid list` : null;
}

/** Queue an email the agent wrote. Blocked text never goes out; it goes to a person instead. */
export async function agentSend(companyId: number, kind: 'follow_up' | 'reply' | 'slots' | 'confirm', text: string, facts: Record<string, unknown> = {}): Promise<number | null> {
  const c = await company(companyId), p = await selectedContact(companyId), s = await settings(), t = await thread(companyId);
  if (c.suppressed || !p?.email) return null;
  const blocked = guard(text, (await writingRules()).avoid);
  const body = `Hi ${p.name.split(' ')[0]},\n\n${text.trim()}${sign(s, kind === 'follow_up')}`, subject = re(t.at(-1)?.subject ?? t[0]?.subject);
  if (blocked || !s.autonomous) {
    await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [companyId]);
    const id = await saveDraft({ companyId, contactId: p.id, kind, subject, body, dedupe: `${kind}:${companyId}:${t.at(-1)?.id}:${Date.now()}`, facts: { ...facts, blocked } });
    if (blocked) {
      await mistake(companyId, 'guardrail', `Held an email to ${c.name}: it ${blocked}`, text);
      await escalate(companyId, 'guardrail', `An email to ${c.name} was held`, `The agent's ${LABEL[kind]} ${blocked}, so it was not sent. Edit it in Review, or write your own.`);
    }
    return id;
  }
  return tx(async () => {
    const r = await one<{ id: number }>(`insert into messages(company_id,contact_id,direction,kind,subject,body,ai_subject,ai_body,status,approved_hash,approved_at,approved_by,dedupe,facts)
      values($1,$2,'out',$3,$4,$5,$4,$5,'approved',$6,now(),'agent',$7,$8) on conflict(dedupe) do nothing returning id`,
      [companyId, p.id, kind, subject, body, hashOf(subject, body), `${kind}:${companyId}:${t.at(-1)?.id ?? 0}:${facts.attempt ?? ''}`, j(facts)]);
    if (!r) return null;
    await enqueue('outreach.send', { messageId: r.id }, { companyId });
    return r.id;
  });
}

/** The only door out of the app. Sends exactly the approved text, once. */
export async function sendMessage(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (m.status === 'sending') return unknown(m, 'The app stopped while this was being sent.');
  if (m.status !== 'approved') return `Nothing to send (${m.status})`;
  if (m.approved_hash !== hashOf(m.subject, m.body)) throw new Permanent('The text changed after approval, so it was not sent');
  const c = await company(m.company_id), p = await one('select * from contacts where id=$1', [m.contact_id]), s = await settings();
  if (c.suppressed) { await q(`update messages set status='discarded' where id=$1`, [m.id]); return 'Not sent: they asked not to be contacted'; }
  if (!p?.email) throw new Permanent('The contact has no email address');
  const to = s.testInbox || p.email; // while a test inbox is set, nothing reaches a prospect
  const prev = await one<Message>(`select * from messages where company_id=$1 and thread_id is not null order by at desc limit 1`, [c.id]);
  if (!isDemo()) await gmailReady();
  if (!(await one(`update messages set status='sending', sent_to=$2 where id=$1 and status='approved' returning id`, [m.id, to]))) return 'Already being sent';
  const out = compose(m); // the approved text, with the times as buttons
  let sent: { id: string; threadId: string };
  if (isDemo()) sent = { id: `demo-out-${m.id}`, threadId: `demo-${c.id}` };
  else try {
    sent = await gmailSend({ fromName: s.senderName, to, subject: m.subject, body: out.text, html: out.html, threadId: prev?.thread_id, inReplyTo: prev?.rfc_id });
  } catch (e) {
    if (e instanceof HttpError && [401, 403, 429].includes(e.status)) { // not let in, so it did not go out: keep the approval and wait for access
      await q(`update messages set status='approved' where id=$1`, [m.id]);
      throw e;
    }
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) { // refused, so it certainly did not go out
      await q(`update messages set status=$2 where id=$1`, [m.id, m.approved_by === 'person' ? 'draft' : 'failed']);
      throw new Permanent(`Gmail refused the email. ${e.message}`);
    }
    // Retrying could send it twice, so a person checks instead (the retry table's one exception for send_email).
    return unknown(m, `Gmail did not confirm (${(e as Error).message.slice(0, 120)}).`, e);
  }
  await markSent(m.id, sent);
  return `Sent to ${to}`;
}

export async function markSent(messageId: number, sent: { id: string | null; threadId: string | null }) {
  const m = await message(messageId);
  await tx(async () => {
    await q(`update messages set status='sent', provider_id=$2, thread_id=$3, simulated=$4, at=now() where id=$1`, [m.id, sent.id, sent.threadId, isDemo()]);
    const c = await company(m.company_id), text = `${isDemo() ? 'Simulated send of' : 'Sent'} the ${LABEL[m.kind]}${m.approved_by === 'agent' ? ' (by the agent)' : ''}`;
    if (m.kind === 'intro' || m.kind === 'follow_up') { if (!['meeting_scheduling', 'meeting_booked', 'interested', 'replied'].includes(c.status)) await setStatus(c.id, 'email_sent', text, 'Outreach'); else await log('Outreach', text, { companyId: c.id }); }
    else if (m.kind === 'slots' && c.status !== 'meeting_booked') await setStatus(c.id, 'meeting_scheduling', text, 'Outreach');
    else await log('Outreach', text, { companyId: c.id });
    await enqueue('crm.sync', { companyId: c.id }, { companyId: c.id });
  });
}
async function unknown(m: Message, why: string, e: unknown = new Error(why)) {
  await q(`update messages set status='send_unknown' where id=$1`, [m.id]);
  await recordError(e, { step: 'outreach.send', doing: 'Sending an email', outcome: 'handed', companyId: m.company_id });
  await review('send_unknown', 'Check whether an email went out', `${why} Look in your Gmail Sent folder, then say what you found. It will not be sent twice.`, { companyId: m.company_id, messageId: m.id });
  return 'Send not confirmed, waiting for a person';
}

export async function escalate(companyId: number, kind: string, title: string, detail: string, payload?: Record<string, unknown>) {
  const c = await company(companyId);
  if (!['rejected', 'not_a_fit', 'needs_review'].includes(c.status)) await setStatus(companyId, 'needs_review', title, 'Reply management');
  await review(kind, title, detail, { companyId, payload });
  await q(`insert into agent_state(company_id, escalated) values($1,$2) on conflict(company_id) do update set escalated=$2, updated_at=now()`, [companyId, title]);
  await mistake(companyId, 'escalation', title, detail);
}

/* ---------- Follow-ups: when to follow up, when to wait, when to stop ---------- */

const ANGLES = ['a short, friendly nudge that refers back to the first email', 'a new reason to talk, from evidence the first email did not use', 'a polite last note that leaves the door open'];
export async function sweepFollowUps(now = new Date()): Promise<string> {
  const s = await settings();
  let sent = 0, stopped = 0;
  const rows = await q<{ id: number }>(`select id from companies where status in ('email_sent','follow_up_due','replied','interested','meeting_scheduling') and not suppressed and (snooze_until is null or snooze_until <= $1)`, [now]);
  for (const { id } of rows) {
    const c = await company(id), t = await thread(id), last = t.at(-1);
    if (!last || (last.direction === 'in' && last.analysis?.intent !== 'out_of_office')) continue; // they spoke last, so it's our turn, handled by the agent
    if (await one(`select 1 from messages where company_id=$1 and status in ('draft','approved','sending','send_unknown')`, [id])) continue;
    if (await one(`select 1 from reviews where company_id=$1 and resolved_at is null`, [id])) continue;
    const lastTalk = t.findLastIndex((m) => m.direction === 'in' && m.analysis?.intent !== 'out_of_office');
    const attempts = t.slice(lastTalk + 1).filter((m) => m.kind === 'follow_up').length;
    const from = new Date(Math.max(+last.at, +(c.snooze_until ?? 0)));
    const wait = s.followUpDays[Math.min(attempts, s.followUpDays.length - 1)] ?? 7;
    if (c.snooze_until ? now < c.snooze_until : now < addBusinessDays(from, wait)) continue;
    if (attempts >= s.followUpDays.length) {
      await tx(async () => {
        await setStatus(id, 'no_response', `No answer after ${attempts} follow-ups`, 'Reply management');
        await q(`update meetings set status='cancelled' where company_id=$1 and status='proposing'`, [id]);
        await review('no_response', `${c.name} never answered`, `${attempts} follow-ups went unanswered. Close it, or choose another contact at the company.`, { companyId: id });
        await mistake(id, 'escalation', `${c.name}: no answer after ${attempts} follow-ups`);
      });
      stopped++;
      continue;
    }
    if (c.snooze_until) await q('update companies set snooze_until=null where id=$1', [id]);
    await setStatus(id, 'follow_up_due', `No answer for ${wait} working days`, 'Reply management');
    await enqueue('outreach.follow_up', { companyId: id, attempt: attempts + 1 }, { companyId: id });
    sent++;
  }
  return `${sent} follow-ups due, ${stopped} handed to you`;
}

export async function sendFollowUp(companyId: number, attempt: number): Promise<string> {
  const c = await company(companyId), p = await selectedContact(companyId), t = await thread(companyId), s = await settings();
  if (c.status !== 'follow_up_due' || c.suppressed || !p?.email) return 'No longer needed';
  const intro = t.find((m) => m.kind === 'intro');
  const ev = (await q(`select claim, quote, id from evidence where company_id=$1 order by strength desc`, [companyId])).filter((e) => !(intro?.facts?.evidence ?? []).includes(e.id));
  const offering = (await one<{ times_proposed: string[] }>('select times_proposed from agent_state where company_id=$1', [companyId]))?.times_proposed ?? [];
  const still = offering.filter((x) => +new Date(x) > Date.now() + s.leadHours * 36e5);
  const angle = t.some((m) => m.kind === 'slots') && offering.length ? 'a check on whether any of the times offered works, or another time is better' : ANGLES[Math.min(attempt - 1, ANGLES.length - 1)];
  const text = await writeFollowUp({ name: p.name, company: c.name, attempt, of: s.followUpDays.length, angle, evidence: ev.slice(0, 3).map((e) => `${e.claim} ("${e.quote}")`), productFacts: s.productFacts,
    thread: t.map((m) => `${m.direction === 'out' ? 'Us' : 'Them'}: ${m.body}`).join('\n\n') });
  const times = offering.length && still.length ? `\n\nThe times I offered:\n\n${still.map((x) => `- ${fmtSlot(x)}`).join('\n')}` : '';
  await agentSend(companyId, 'follow_up', text + times, { attempt, ...(offering.length ? { slots: still, open_times: true } : {}) });
  await q(`insert into agent_state(company_id, follow_ups, last_action) values($1,$2,'follow_up') on conflict(company_id) do update set follow_ups=$2, last_action='follow_up', updated_at=now()`, [companyId, attempt]);
  return `Follow-up ${attempt} sent`;
}

/** A reply the Growth Lead writes herself. It still goes through Review so she sees the exact text once. */
export async function draftReply(companyId: number, text: string, dedupe: string, facts?: unknown) {
  const p = await selectedContact(companyId), t = await thread(companyId), s = await settings();
  if (!p?.email) throw new Permanent('The contact has no email address');
  await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [companyId]);
  return saveDraft({ companyId, contactId: p.id, kind: 'reply', subject: re(t.at(-1)?.subject ?? t[0]?.subject), body: `Hi ${p.name.split(' ')[0]},\n\n${text.trim()}${sign(s, false)}`, dedupe, facts });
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
