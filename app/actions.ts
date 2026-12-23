'use server';
import { after } from 'next/server';
import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { COOKIE, issue, needsSetup, open, same, valid } from '@/lib/auth';
import { isDemo, keys, Permanent } from '@/lib/config';
import { one, q } from '@/lib/db';
import { saveSettings, settings } from '@/lib/settings';
import { requireScraper } from '@/lib/connectors/github';
import { drain, retry, startRun, wakeScraper } from '@/lib/orchestrator';
import { approve, draftReply, markSent, reject, stopContact } from '@/lib/agents/outreach';
import { addContactByHand, choose, lookAgain } from '@/lib/agents/contact';
import { addManualEvidence } from '@/lib/agents/research';
import { getState, matchReply, offerTimes, receive, settleTime } from '@/lib/agents/agent';
import { startAgain } from '@/lib/agents/practice';
import { newEvalRun } from '@/lib/evals/run';
import { overrule } from '@/lib/agents/qualification';
import { company, enqueue, log, resolveReviews, setStatus, thread } from '@/lib/agents/memory';
import { disconnectGoogle } from '@/lib/connectors/google';
import { prepareHubspot } from '@/lib/connectors/hubspot';
import { classify, markFixed, recordError, tryNow } from '@/lib/errors';
import { testAccounts } from '@/lib/doctor';
import { SIGNALS } from '@/lib/rules/stage2';
import { toDomain } from '@/lib/rules/domain';
import { istDay } from '@/lib/rules/slots';
import { re } from '@/lib/agents/outreach';

const str = (f: FormData, k: string, max = 20000) => String(f.get(k) ?? '').trim().slice(0, max);
const num = (f: FormData, k: string) => { const n = Number(f.get(k)); if (!Number.isInteger(n) || n < 1) throw new Permanent('That item no longer exists'); return n; };
const int = (f: FormData, k: string, lo: number, hi: number) => { const n = Math.round(Number(f.get(k))); if (!Number.isFinite(n) || n < lo || n > hi) throw new Permanent(`Enter a number from ${lo} to ${hi}`); return n; };

/** Every action checks sign-in itself, reports its result in one line, and sets the agents to work. */
async function run(fn: () => Promise<string | void>) {
  const jar = await cookies();
  if (needsSetup() || !(open() || valid(jar.get(COOKIE)?.value))) redirect('/login');
  let msg: string | void;
  try { msg = await fn(); } catch (e) {
    const f = classify(e);
    if (f.kind !== 'data') await recordError(e, { step: 'app.action', doing: 'Something you pressed', outcome: 'gave_up' });
    msg = f.kind === 'unexpected' ? `!That didn't work, and it's logged under Errors. ${f.message.slice(0, 200)}` : `!${(e as Error).message.slice(0, 300)}`;
  }
  if (msg) jar.set('flash', msg, { path: '/', maxAge: 30, sameSite: 'lax' });
  after(() => drain());
  revalidatePath('/', 'layout');
}

export async function login(f: FormData) {
  if (!keys.password()) redirect('/');
  if (!same(str(f, 'password'), keys.password())) { await new Promise((r) => setTimeout(r, 800)); redirect('/login?wrong=1'); }
  const c = issue();
  (await cookies()).set(COOKIE, c.value, { httpOnly: true, sameSite: 'lax', secure: (await headers()).get('x-forwarded-proto') === 'https', maxAge: c.maxAge, path: '/' });
  redirect('/');
}

/* Discovery and research */
export const startDiscovery = async () => run(async () => { requireScraper(); await startRun('manual', istDay()); return `Discovery started${await wakeScraper()}`; });
export const researchSites = async (f: FormData) => run(async () => {
  const raw = str(f, 'sites').split(/[\s,;]+/).filter(Boolean), ok = [...new Set(raw.map(toDomain).filter((d): d is string => !!d))];
  if (!ok.length) throw new Permanent('Enter at least one website, such as acme.com');
  if (ok.length > 25) throw new Permanent('Add up to 25 websites at a time');
  requireScraper();
  await startRun('websites', istDay(), ok);
  const how = await wakeScraper(), bad = raw.length - raw.filter(toDomain).length;
  return `Researching ${ok.length} ${ok.length === 1 ? 'company' : 'companies'}${bad ? `. ${bad} entries were not websites` : ''}${how}`;
});
export const rerun = async (f: FormData) => run(async () => { requireScraper(); const id = num(f, 'company'); await enqueue('company.research', { companyId: id }, { companyId: id }); return `Research queued again${await wakeScraper()}`; });
export const retryTasks = async (f: FormData) => run(async () => {
  const n = await retry(f.get('task') ? [num(f, 'task')] : 'blocked');
  // The card goes; if the step fails again, a fresh card says so.
  if (f.get('review')) await q(`update reviews set resolved_at=now(), resolution='Retried' where id=$1 and resolved_at is null`, [num(f, 'review')]);
  return n ? `Trying again${await wakeScraper()}` : 'Already done or retried';
});
/** Clears any card, including ones that belong to no company. */
export const dismissReview = async (f: FormData) => run(async () => {
  const r = await one(`update reviews set resolved_at=now(), resolution='Dismissed' where id=$1 and resolved_at is null returning id`, [num(f, 'review')]);
  return r ? 'Dismissed' : 'Already cleared';
});
export const addEvidence = async (f: FormData) => run(async () => {
  const signal = str(f, 'signal'), url = str(f, 'url', 1000), claim = str(f, 'claim', 300);
  if (!(SIGNALS as readonly string[]).includes(signal) || !claim) throw new Permanent('Choose a signal and say what you found');
  if (url && !/^https?:\/\//i.test(url)) throw new Permanent('The link must start with http:// or https://');
  await addManualEvidence(num(f, 'company'), { signal, claim, quote: str(f, 'quote', 1500), source: str(f, 'source', 60) || 'You', url: url || null, strength: int(f, 'strength', 1, 3) });
  return 'Evidence added. Scoring again';
});

/* The human gate on the first email */
export const reviewDraft = async (f: FormData) => run(async () => {
  const id = num(f, 'message'), subject = str(f, 'subject', 300), body = str(f, 'body').replace(/\r\n/g, '\n'), what = str(f, 'do');
  if (what === 'reject') { await reject(id, str(f, 'reason', 500)); return 'Rejected. A new draft is being written with your reason'; }
  if (what === 'save') {
    if (!(await q(`update messages set subject=$2, body=$3 where id=$1 and status='draft' returning id`, [id, subject, body])).length) throw new Permanent('This email is no longer a draft');
    return 'Changes saved. Not sent yet';
  }
  await approve(id, subject, body);
  return (await settings()).testInbox ? 'Approved. Sending to your test inbox' : isDemo() ? 'Approved. Sending is simulated in demo mode' : 'Approved and on its way';
});
export const writeReply = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), text = str(f, 'text');
  if (!text) throw new Permanent('Write something first');
  if ((await company(id)).suppressed) throw new Permanent('They asked not to be contacted');
  await draftReply(id, text, `hand:${id}:${Date.now()}`, { byHand: true });
  await resolveReviews(id, null, 'You wrote a reply');
  return 'Reply added to Review. Approve it there to send';
});
export const confirmSent = async (f: FormData) => run(async () => {
  const id = num(f, 'message'), c = num(f, 'company');
  if (f.get('went') === 'yes') await markSent(id, { id: null, threadId: null });
  else await q(`update messages set status=case when approved_by='person' then 'draft' else 'failed' end, approved_hash=case when approved_by='person' then null else approved_hash end where id=$1 and status='send_unknown'`, [id]);
  await resolveReviews(c, ['send_unknown'], f.get('went') === 'yes' ? 'It was sent' : 'It was not sent');
  return f.get('went') === 'yes' ? 'Marked as sent' : 'Marked as not sent';
});

/* Escalations */
export const decide = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), what = str(f, 'do'), c = await company(id);
  switch (what) {
    case 'qualify':
      await overrule(id, 'qualify'); await setStatus(id, 'icp_qualified', 'You approved it as a fit', 'You', 'person');
      await resolveReviews(id, ['qualification'], 'Approved as a fit'); await enqueue('contact.find', { companyId: id }, { companyId: id });
      return `${c.name} approved. Finding the right contact`;
    case 'not_fit':
      await overrule(id, 'drop'); await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]);
      await setStatus(id, 'not_a_fit', 'You marked it as not a fit', 'You', 'person'); await resolveReviews(id, null, 'Not a fit');
      return `${c.name} marked as not a fit`;
    case 'interested':
      await q('update companies set suppressed=false where id=$1', [id]);
      await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]); // the times replace the suggested reply
      if (c.status === 'rejected') await setStatus(id, 'interested', 'You reopened it', 'You', 'person');
      await resolveReviews(id, null, 'Read as interested');
      return offerTimes(id);
    case 'book': {
      const start = new Date(str(f, 'time', 40));
      if (isNaN(+start)) throw new Permanent('That time could not be read');
      await q('update companies set suppressed=false where id=$1', [id]);
      const r = await settleTime(id, start, await getState(id), 0);
      if (r.human) return `!${r.summary}`;
      await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]);
      await resolveReviews(id, null, r.summary);
      return r.summary.startsWith('Booked') ? `${c.name}: ${r.summary} Confirmation sent.` : `${c.name}: that time is taken, so the nearest open times were sent`;
    }
    case 'declined': await stopContact(id, 'You closed it', 'You', 'person'); return 'Closed. No more emails will be sent';
    case 'close': await stopContact(id, 'You closed it after no answer', 'You', 'person'); return 'Closed';
    default: throw new Permanent('Unknown choice');
  }
});
export const cancelMeeting = async (f: FormData) => run(async () => {
  const id = num(f, 'company');
  await q(`update meetings set status='cancelled' where company_id=$1 and status in ('agreed','booked')`, [id]);
  await q(`update agent_state set meeting_status='unscheduled' where company_id=$1`, [id]);
  await setStatus(id, 'needs_review', 'You marked the call as cancelled', 'You', 'person');
  await log('Scheduling', 'Call marked as cancelled', { companyId: id, by: 'person' });
  return isDemo() ? 'Call cancelled' : 'Marked as cancelled here. Delete the event in Google Calendar to tell the attendee';
});

/* Testing */
export const testAgain = async (f: FormData) => run(async () => startAgain(num(f, 'company')));

/* Contacts */
export const findContactsAgain = async () => run(async () => {
  const waiting = await tryNow({ services: ['Hunter'] }), n = (await lookAgain()) + (waiting.length ? await retry(waiting) : 0);
  return n ? `Looking for contacts at ${n} ${n === 1 ? 'company' : 'companies'}. It takes a few minutes` : 'Every scored company already has a contact';
});
export const pickContact = async (f: FormData) => run(async () => {
  const id = num(f, 'company');
  if (await one(`select 1 from messages where company_id=$1 and status='sent'`, [id])) throw new Permanent('An email already went to the current contact');
  return choose(id, num(f, 'contact'), null, 'person');
});
export const addContact = async (f: FormData) => run(async () => {
  const p = { name: str(f, 'name', 80), title: str(f, 'title', 120), email: str(f, 'email', 200).toLowerCase() };
  if (!p.name || !p.title || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(p.email)) throw new Permanent('Enter a name, job title and valid email');
  await addContactByHand(num(f, 'company'), p);
  return `${p.name} is now the contact`;
});

/* Demo only: play the prospect */
export const simulateReply = async (f: FormData) => run(async () => {
  if (!isDemo()) throw new Permanent('Only available in demo mode');
  const id = num(f, 'company'), body = str(f, 'body', 4000);
  if (!body) throw new Permanent('Write a reply first');
  if (!(await one(`select 1 from messages where company_id=$1 and status='sent'`, [id]))) throw new Permanent('Approve the first email to them first');
  await receive(id, { subject: re((await thread(id))[0]?.subject), body, providerId: `demo-in-${id}-${Date.now()}`, threadId: `demo-${id}`, simulated: true });
  return 'Reply delivered. The agent is answering';
});

/* Learning */
export const editRule = async (f: FormData) => run(async () => {
  const what = str(f, 'do');
  if (what === 'add') {
    const text = str(f, 'text', 200), kind = f.get('kind') === 'avoid' ? 'avoid' : 'instruction';
    if (!text) throw new Permanent('Write the rule first');
    await q(`insert into rules(kind,text,origin) values($1,$2,'manual') on conflict do nothing`, [kind, text]);
    return 'Rule added. It applies to every draft from now on';
  }
  const id = num(f, 'id');
  if (what === 'delete') { await q(`delete from rules where id=$1`, [id]); return 'Rule deleted'; }
  await q('update rules set on_ = not on_ where id=$1', [id]);
  return 'Rule updated';
});
export const forgetCorrection = async (f: FormData) => run(async () => {
  await q('delete from corrections where id=$1', [num(f, 'id')]);
  return 'Forgotten. Future drafts will not see it';
});

/* Real replies: was the reading and the action right? */
export const judgeReply = async (f: FormData) => run(async () => { await q(`insert into reply_checks(message_id, ok) select id, $2 from messages where id=$1 and direction='in' on conflict(message_id) do update set ok=$2, at=now()`, [num(f, 'message'), str(f, 'ok') === 'yes']); });
export const assignReply = async (f: FormData) => run(async () => { const c = Number(f.get('company')) || 0; await matchReply(str(f, 'id', 200), c || null); return c ? 'Matched. The agent is reading it' : 'Set aside'; });

/* Evals */
export const runEvals = async () => run(async () => {
  if (!isDemo() && !keys.aiKey()) throw new Permanent('Add AI_API_KEY first');
  if (await one(`select 1 from tasks where type='evals.run' and status in ('queued','running')`)) return 'Evals are already running';
  await enqueue('evals.run', { runId: await newEvalRun() });
  return 'Evals started. Results fill in as they arrive';
});

/* Proof: your own answers, and what the AI costs */
export const saveCheck = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), page = str(f, 'page'), fit = str(f, 'fit');
  if (page === 'yes' || page === 'no') await q(`insert into checks(company_id, page_ok) values($1,$2) on conflict(company_id) do update set page_ok=$2, at=now()`, [id, page === 'yes']);
  else if (['qualify', 'review', 'drop'].includes(fit)) await q(`insert into checks(company_id, fit) values($1,$2) on conflict(company_id) do update set fit=$2, at=now()`, [id, fit]);
  else throw new Permanent('Choose an answer');
});
export const savePrices = async (f: FormData) => run(async () => {
  const p = (k: string) => { const n = Number(f.get(k)); if (!Number.isFinite(n) || n < 0 || n > 100_000) throw new Permanent('Enter the price in rupees per million tokens'); return n; };
  await saveSettings({ priceIn: p('priceIn'), priceOut: p('priceOut') });
  return 'Prices saved';
});

/* Settings */
export const saveSettingsAction = async (f: FormData) => run(async () => {
  const days = str(f, 'followUpDays').split(/[\s,]+/).filter(Boolean).map(Number);
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 60) || days.length > 6) throw new Permanent('Follow-up waits are working days from 1 to 60, up to 6 of them');
  const facts = str(f, 'productFacts').split('\n').map((x) => x.trim()).filter(Boolean);
  if (!facts.length) throw new Permanent('Add at least one approved product fact');
  const inbox = str(f, 'testInbox', 200).toLowerCase();
  if (inbox && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(inbox)) throw new Permanent('The test inbox is not a valid email');
  const qualifyAt = int(f, 'qualifyAt', 1, 100), reviewAt = int(f, 'reviewAt', 0, 99);
  if (reviewAt >= qualifyAt) throw new Permanent('The review score must be below the qualify score');
  await saveSettings({ senderName: str(f, 'senderName', 80) || 'Growth Lead', senderTitle: str(f, 'senderTitle', 120), optOut: str(f, 'optOut', 200), followUpDays: days, productFacts: facts,
    gapMinutes: int(f, 'gapMinutes', 15, 240), leadHours: int(f, 'leadHours', 1, 168), shortlistSize: int(f, 'shortlistSize', 1, 50), qualifyAt, reviewAt,
    maxRounds: int(f, 'maxRounds', 1, 20), sureAt: int(f, 'sureAt', 75, 99), answerQuestions: f.get('answerQuestions') === 'on', maxAgentEmails: int(f, 'maxAgentEmails', 1, 30), minDrafts: int(f, 'minDrafts', 1, 100), flagAbove: int(f, 'flagAbove', 1, 100),
    oooDefaultDays: int(f, 'oooDefaultDays', 1, 30), testInbox: inbox, autonomous: f.get('autonomous') === 'on' });
  return 'Settings saved';
});
export const toggleAgent = async () => run(async () => { const s = await settings(); await saveSettings({ autonomous: !s.autonomous }); return s.autonomous ? 'Agent paused. Replies will come to you' : 'Agent running'; });
export const googleOff = async () => run(async () => { await disconnectGoogle(); return 'Google disconnected'; });
export const hubspotFields = async () => run(async () => {
  if (!keys.hubspot()) throw new Permanent('Add HUBSPOT_TOKEN first');
  await prepareHubspot();
  // Updates that failed for want of these fields can go through now.
  await tryNow({ services: ['HubSpot'] });
  const failed = (await q<{ id: number }>(`select id from tasks where type='crm.sync' and status in ('failed','blocked')`)).map((t) => t.id);
  const n = failed.length ? await retry(failed) : 0;
  if (failed.length) await q(`update reviews set resolved_at=now(), resolution='Retried after adding HubSpot fields' where resolved_at is null and (payload->>'taskId')::int = any($1)`, [failed]);
  return `Fields added to HubSpot${n ? `. Retrying ${n} CRM ${n === 1 ? 'update' : 'updates'}` : ''}`;
});
const SERVICES: Record<string, string[]> = { 'AI model': ['AI model'], 'Web search': ['Serper'], Hunter: ['Hunter'], Google: ['Google', 'Gmail', 'Google Calendar'], HubSpot: ['HubSpot'], 'GitHub Actions': ['GitHub'] };
/* Errors */
export const retryError = async (f: FormData) => run(async () => { const n = await retry(await tryNow({ id: num(f, 'incident') })); return `Trying again${n ? ` with ${n} ${n === 1 ? 'step' : 'steps'}` : ''}${await wakeScraper()}`; });
export const fixError = async (f: FormData) => run(async () => { const n = await retry(await markFixed(num(f, 'incident'), str(f, 'note', 300))); return n ? `Saved. ${n} waiting ${n === 1 ? 'step is' : 'steps are'} trying again` : 'Marked as fixed'; });

export const checkAccounts = async () => run(async () => { const r = await testAccounts(), bad = r.filter((x) => !x.ok).length;
  await retry(await tryNow({ services: r.filter((x) => x.ok).flatMap((x) => SERVICES[x.name] ?? []) }));
  // Work waiting on an account that now passes can go.
  return bad ? `!${bad} of ${r.length} checks did not pass` : 'Every account works'; });
