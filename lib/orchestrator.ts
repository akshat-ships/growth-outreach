/** Central orchestration: one durable queue, retries, dependencies and stop points. */
import { isDemo, NotConnected, Permanent, scrapesOnGithub } from './config';
import { getMeta, one, q, setMeta } from './db';
import { ist, istDay } from './rules/slots';
import { enqueue, log, review } from './agents/memory';
import { discover } from './agents/discovery';
import { research } from './agents/research';
import { qualify } from './agents/qualification';
import { findContact, researchPerson } from './agents/contact';
import { draftIntro, sendFollowUp, sendMessage, sweepFollowUps } from './agents/outreach';
import { handleReply, pollReplies } from './agents/agent';
import { startScraper } from './connectors/github';
import { syncCrm } from './agents/crm';
import { capture } from './agents/learning';

export type Task = { id: number; type: string; payload: any; run_id: number | null; company_id: number | null; attempts: number };
type Handler = (p: any, t: Task) => Promise<string | void>;

export const AGENTS: Record<string, { agent: string; doing: string; run: Handler }> = {
  'discovery.run': { agent: 'Discovery', doing: 'Collecting companies', run: (p) => discover(p.runId) },
  'company.research': { agent: 'Company research', doing: 'Reading sources', run: (p, t) => research(p.companyId, t.run_id) },
  'company.qualify': { agent: 'ICP qualification', doing: 'Scoring the evidence', run: (p, t) => qualify(p.companyId, t.run_id) },
  'contact.find': { agent: 'Contact discovery', doing: 'Finding the right person', run: (p, t) => findContact(p.companyId, t.run_id) },
  'contact.research': { agent: 'Contact discovery', doing: 'Researching the contact', run: (p) => researchPerson(p.companyId) },
  'outreach.draft': { agent: 'Outreach', doing: 'Writing the first email', run: (p) => draftIntro(p.companyId) },
  'outreach.follow_up': { agent: 'Outreach', doing: 'Sending a follow-up', run: (p) => sendFollowUp(p.companyId, p.attempt) },
  'outreach.send': { agent: 'Outreach', doing: 'Sending an email', run: (p) => sendMessage(p.messageId) },
  'outreach.sweep': { agent: 'Reply management', doing: 'Checking who needs a follow-up', run: () => sweepFollowUps() },
  'reply.poll': { agent: 'Reply management', doing: 'Checking for replies', run: () => pollReplies() },
  'reply.process': { agent: 'Reply management', doing: 'Answering a reply', run: (p) => handleReply(p.messageId) },
  'crm.sync': { agent: 'CRM operations', doing: 'Updating HubSpot', run: (p) => syncCrm(p.companyId) },
  'learning.capture': { agent: 'Feedback and learning', doing: 'Capturing your edit', run: (p) => capture(p.messageId) },
};

/** Tasks that fetch from the web. In live mode only the GitHub Actions job takes these. */
export const SCRAPE = ['discovery.run', 'company.research'];
/** What follows scraping. Whoever is running, the job or the app, can do these. */
export const PREPARE = ['company.qualify', 'contact.find', 'contact.research', 'outreach.draft'];
const appTypes = () => Object.keys(AGENTS).filter((t) => !scrapesOnGithub() || !SCRAPE.includes(t));

const MAX_ATTEMPTS = 3;

async function claim(types: string[]): Promise<Task | undefined> {
  // A task still "running" after 10 minutes belonged to a process that died.
  return one<Task>(`update tasks set status='running', attempts=attempts+1, locked_at=now() where id = (
      select id from tasks where type = any($1) and ((status='queued' and run_after <= now()) or (status='running' and locked_at < now() - interval '10 minutes'))
      order by run_after, id for update skip locked limit 1) returning *`, [types]);
}

async function execute(t: Task) {
  const h = AGENTS[t.type];
  try {
    if (!h) throw new Permanent(`Unknown task ${t.type}`);
    const result = await h.run(t.payload, t);
    await q(`update tasks set status='done', finished_at=now(), result=$2, error=null where id=$1`, [t.id, result ?? null]);
    // A step that now works makes its older failure cards out of date.
    await q(`update reviews set resolved_at=now(), resolution='Worked on a later try' where resolved_at is null
      and coalesce(company_id,0) = coalesce($1::int,0) and (kind = $2 or (kind like 'connect:%' and payload->>'taskType' = $3))`, [t.company_id ?? null, `failed:${t.type}`, t.type]);
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    const blocked = e instanceof NotConnected, final = blocked || e instanceof Permanent || t.attempts >= MAX_ATTEMPTS;
    if (!final) {
      const wait = 20 * 3 ** (t.attempts - 1);
      await q(`update tasks set status = case when exists(select 1 from tasks o where o.key=tasks.key and o.status='queued') then 'done' else 'queued' end,
               run_after=now() + make_interval(secs => $2), error=$3 where id=$1`, [t.id, wait, msg]);
      return;
    }
    await q(`update tasks set status=$2, finished_at=now(), error=$3 where id=$1`, [t.id, blocked ? 'blocked' : 'failed', msg]);
    await log(h?.agent ?? 'Orchestrator', `Stopped: ${msg}`, { companyId: t.company_id ?? undefined, runId: t.run_id });
    await review(blocked ? `connect:${(e as NotConnected).service}` : `failed:${t.type}`,
      blocked ? `Connect ${(e as NotConnected).service} to continue` : `${h?.agent ?? 'A step'} could not finish`, msg,
      { companyId: blocked ? undefined : t.company_id ?? undefined, payload: { taskId: t.id, taskType: t.type } });
  }
}

const g = globalThis as unknown as { __gopsDrain?: Promise<number> };
/** Work through the queue until it is empty or time runs out. One drain per process. */
export function drain(budgetMs = 240_000, workers = 3, types = appTypes()): Promise<number> {
  if (g.__gopsDrain) return g.__gopsDrain;
  const stop = Date.now() + budgetMs;
  let done = 0;
  const worker = async () => {
    while (Date.now() < stop) {
      const t = await claim(types);
      if (!t) return;
      await execute(t);
      done++;
    }
  };
  g.__gopsDrain = (async () => {
    try {
      // A worker can finish while another is still adding work, so go round until nothing is left.
      for (let last = -1; last !== done && Date.now() < stop;) { last = done; await Promise.all(Array.from({ length: workers }, worker)); }
      return done;
    } finally { g.__gopsDrain = undefined; }
  })();
  return g.__gopsDrain;
}

/** Put blocked or failed work back in the queue, for example after adding a key. */
export async function retry(taskIds: number[] | 'blocked') {
  const rows = taskIds === 'blocked' ? await q<Task>(`select * from tasks where status='blocked'`) : await q<Task>(`select * from tasks where id = any($1) and status in ('blocked','failed')`, [taskIds]);
  for (const t of rows) {
    await q(`update tasks set status='done', result='Retried' where id=$1`, [t.id]);
    await enqueue(t.type, t.payload, { companyId: t.company_id ?? undefined, runId: t.run_id });
  }
  if (taskIds === 'blocked') await q(`update reviews set resolved_at=now(), resolution='Retried' where kind like 'connect:%' and resolved_at is null`);
  return rows.length;
}

export async function startRun(trigger: 'schedule' | 'manual' | 'websites', day: string, websites?: string[]): Promise<number | null> {
  const r = await one<{ id: number }>(`insert into runs(trigger,day,stats) values($1,$2,$3)
    on conflict (day) where trigger='schedule' do nothing returning id`, [trigger, day, JSON.stringify(websites ? { websites } : {})]);
  if (!r) return null; // today's scheduled run already happened
  await enqueue('discovery.run', { runId: r.id }, { runId: r.id });
  return r.id;
}

/** Regular checks: replies every 2 minutes, follow-ups every hour. Safe to call as often as you like. */
export async function housekeeping() {
  const due = async (k: string, ms: number) => { const t = await getMeta<number>(k); if (t && Date.now() - t < ms) return false; await setMeta(k, Date.now()); return true; };
  if (!isDemo() && (await due('last_poll', 120_000))) await enqueue('reply.poll', {});
  if (await due('last_sweep', 3_600_000)) await enqueue('outreach.sweep', {});
}
/** Local stand-in for the hosted cron: weekdays from 8:00 AM IST, once, catching up until noon if the computer was asleep. */
export async function localSchedule(now = new Date()) {
  const l = ist(now), w = l.getUTCDay(), h = l.getUTCHours();
  if (!isDemo() && !scrapesOnGithub() && w > 0 && w < 6 && h >= 8 && h < 12) await startRun('schedule', istDay(now));
  await housekeeping();
}
/** Work under way: here in the app, and waiting for or running on GitHub. */
export async function pending(): Promise<{ app: number; github: number }> {
  return (await one<{ app: number; github: number }>(`select count(*) filter (where type = any($1))::int app, count(*) filter (where not type = any($1))::int github
    from tasks where status='running' or (status='queued' and run_after < now() + interval '2 minutes')`, [appTypes()]))!;
}
/** Start the GitHub job if there is scraping to do. The work stays queued if GitHub says no. */
export async function wakeScraper() {
  if (!scrapesOnGithub() || !(await one(`select 1 from tasks where status='queued' and type = any($1)`, [SCRAPE]))) return '';
  try { await startScraper(); return '. GitHub Actions is starting, which usually takes a minute'; }
  catch (e) { throw new Permanent(`The work is queued, but GitHub Actions could not be started: ${(e as Error).message.slice(0, 160)}`); }
}
