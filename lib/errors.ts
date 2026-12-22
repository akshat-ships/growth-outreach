/**
 * What happens when something goes wrong.
 * Errors are grouped by their cause, not by the step that hit them: ten updates refused by HubSpot are one problem.
 * When a service is down, refuses a key or runs out of credit, the work waits instead of failing. One step tries again
 * after a while, and when it works everything that was waiting carries on. A person is asked only when they can help.
 */
import { NotConnected, OutOfQuota, Permanent } from './config';
import { one, q } from './db';
import { HttpError, NoAnswer } from './connectors/http';
import { review } from './agents/memory';

export type Kind = 'connection' | 'limit' | 'outage' | 'data' | 'unexpected';
export type Outcome = 'retrying' | 'waiting' | 'gave_up' | 'skipped' | 'handed';
export const KIND_NAME: Record<Kind, string> = { connection: 'Access', limit: 'Limit reached', outage: 'Outage', data: "Couldn't be done", unexpected: 'Unexpected' };
export const KIND_DOES: Record<Kind, string> = {
  connection: 'Work that needs it waits. One step tries again every so often, and once it gets in, everything waiting carries on.',
  limit: 'Work that needs it waits for the limit to reset, then carries on.',
  outage: 'Tried again up to 3 times, then the work waits for the service to come back.',
  data: 'Not repeated, because the same thing would happen again.',
  unexpected: 'Tried again up to 3 times, then stopped.',
};
/** Kinds where the service is the problem, so every step that uses it should wait. */
const WHOLE_SERVICE: Kind[] = ['connection', 'limit', 'outage'];
export const isServiceKind = (k: Kind) => WHOLE_SERVICE.includes(k);

export type Fault = { kind: Kind; service: string | null; message: string; waitSeconds: number | null };
/** Keys, passwords and addresses never reach the error log. */
export const scrub = (s: string) => s
  .replace(/:\/\/[^/@\s]+@/g, '://***@').replace(/\b(bearer|token|key|secret|password)(["'\s:=]+)[\w.\-~+/]{12,}/gi, '$1$2***')
  .replace(/\b(sk|pat|ghp|github_pat|ya29|AIza)[-_][\w.-]{8,}/g, '***').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '(email)');

export function classify(e: unknown): Fault {
  const x = e as any, message = scrub(String(x?.message ?? x)).slice(0, 500), f = (kind: Kind, service: string | null = null, waitSeconds: number | null = null): Fault => ({ kind, service, message, waitSeconds });
  if (e instanceof NotConnected) return f('connection', e.service);
  if (e instanceof OutOfQuota) return f('limit', e.service, 3600);
  if (e instanceof NoAnswer) return f('outage', e.service);
  if (e instanceof HttpError && e.service) {
    if (e.status === 402 || e.status === 429 || /not enough credit|quota|rate.?limit|usage limit/i.test(e.message)) return f('limit', e.service, e.waitSeconds ?? (e.status === 429 ? 60 : 3600));
    if (e.status === 401 || e.status === 403) return f('connection', e.service);
    if (e.status >= 500) return f('outage', e.service);
    return f('data', e.service);
  }
  if (e instanceof HttpError && e.status >= 500) return f('unexpected'); // a company's website, not one of our services
  if (e instanceof Permanent || e instanceof HttpError) return f('data');
  const code = String(x?.code ?? x?.cause?.code ?? '');
  if (/^(ECONN|ENOTFOUND|ETIMEDOUT|EAI_|57P|08|53)/.test(code)) return f('outage', x?.severity || /^(57P|08|53)/.test(code) ? 'Database' : null);
  return f('unexpected');
}

/** The same problem gives the same fingerprint, whatever the company, number or address in it. */
export const fingerprint = (f: Fault, step: string) => isServiceKind(f.kind) && f.service ? `${f.service}|${f.kind}`
  : `${step}|${f.message.toLowerCase().replace(/https?:\/\/\S+/g, 'url').replace(/"[^"]*"|'[^']*'/g, '""').replace(/\d+/g, '#').slice(0, 140)}`;

const FIX: Record<string, string> = {
  'AI model': 'Check AI_API_KEY, AI_BASE_URL and AI_MODEL in Vercel and in GitHub, then redeploy.',
  Google: 'Press Connect next to Google in Settings.', Gmail: 'Reconnect Google in Settings and allow every permission.', 'Google Calendar': 'Reconnect Google in Settings and allow every permission.',
  HubSpot: 'Check HUBSPOT_TOKEN in Vercel. If the message names a missing scope, add it to the key in HubSpot.',
  Hunter: 'Check HUNTER_API_KEY in Vercel and in GitHub.', Serper: 'Check SERPER_API_KEY in Vercel and in GitHub.', GitHub: 'Check GH_TOKEN in Vercel. It needs Actions: read and write on this repository.',
};
export function advice(kind: Kind, service: string | null): string {
  if (kind === 'connection') return FIX[service ?? ''] ?? 'Check this account in Settings.';
  if (kind === 'limit') return `Top up or upgrade ${service ?? 'the account'} if this keeps happening. Otherwise it clears when the limit resets.`;
  if (kind === 'outage') return `Nothing to do. ${service ?? 'The service'} has to come back by itself.`;
  if (kind === 'data') return 'Read the message. Fix what it names, then try again.';
  return 'This may be a fault in the app. Try again, and send the message to whoever maintains it if it comes back.';
}

const TITLE = (f: Fault, doing: string) => ({
  connection: `${f.service} refused access`, limit: `${f.service} has reached its limit`, outage: `${f.service ?? 'A service'} isn't answering`,
  data: `${doing} could not finish`, unexpected: `${doing} stopped unexpectedly`,
})[f.kind];

/** Waits of 5, 15, 60 minutes, then every 2 hours. A refused key is checked less often than an outage. */
const holdMinutes = (kind: Kind, n: number) => (kind === 'connection' ? [15, 60, 120] : [5, 15, 60, 120])[Math.min(n, kind === 'connection' ? 2 : 3)];
const CARD_AFTER_MINUTES = 60; // an outage or a short rate limit usually clears before anyone could help

export type Incident = {
  id: number; fingerprint: string; kind: Kind; service: string | null; steps: string[]; title: string; message: string; status: 'open' | 'resolved'; count: number; opens: number;
  first_at: Date; opened_at: Date; last_at: Date; hold_until: Date | null; holds: number; touched_at: Date | null; resolved_at: Date | null; resolution: 'itself' | 'you' | 'quiet' | null; fix_note: string | null;
};
/** SQL that is true for a task whose service is being given time to recover. */
export const HELD = `exists (select 1 from incidents i where i.status='open' and i.hold_until > now() and tasks.type = any(i.steps))`;

/** Record one failure. Never throws: a broken error log must not break the work. */
export async function recordError(e: unknown, o: { step: string; doing: string; outcome: Outcome; companyId?: number | null; taskId?: number | null }): Promise<Incident | null> {
  try {
    const f = classify(e), wait = o.outcome === 'waiting';
    const i = (await one<Incident>(`insert into incidents(fingerprint,kind,service,steps,title,message) values($1,$2,$3,array[$4],$5,$6)
      on conflict (fingerprint) do update set count = incidents.count + 1, last_at = now(), message = excluded.message, title = excluded.title,
        steps = case when $4 = any(incidents.steps) then incidents.steps else incidents.steps || $4::text end,
        status = 'open', opens = incidents.opens + (incidents.status = 'resolved')::int,
        opened_at = case when incidents.status = 'resolved' then now() else incidents.opened_at end,
        holds = case when incidents.status = 'resolved' then 0 else incidents.holds end,
        hold_until = case when incidents.status = 'resolved' then null else incidents.hold_until end,
        touched_at = case when incidents.status = 'resolved' then null else incidents.touched_at end,
        resolved_at = null, resolution = null
      returning *`, [fingerprint(f, o.step), f.kind, f.service, o.step, TITLE(f, o.doing), f.message]))!;
    await q('insert into incident_events(incident_id,company_id,task_id,step,message,outcome) values($1,$2,$3,$4,$5,$6)', [i.id, o.companyId ?? null, o.taskId ?? null, o.step, f.message, o.outcome]);
    if (wait && !(i.hold_until && +new Date(i.hold_until) > Date.now())) {
      const secs = Math.max(holdMinutes(f.kind, i.holds) * 60, f.waitSeconds ?? 0);
      await q(`update incidents set holds = holds + 1, hold_until = now() + make_interval(secs => $2) where id=$1`, [i.id, secs]);
    }
    return i;
  } catch (x) { console.error('Could not record an error:', (x as Error).message, '| original:', (e as Error)?.message); return null; }
}

/** One card per problem, updated as more steps run into it. */
export async function showCard(id: number) {
  const i = await one<Incident>(`select * from incidents where id=$1 and status='open'`, [id]);
  if (!i) return;
  const n = (await one<{ tasks: number; companies: number; name: string | null; company: number | null }>(`select count(*)::int tasks, count(distinct t.company_id)::int companies, min(c.name) name, min(c.id) company
    from tasks t left join companies c on c.id=t.company_id where t.incident_id=$1 and t.status in ('blocked','failed')`, [id]))!;
  const minutes = (Date.now() - +new Date(i.opened_at)) / 60_000;
  if ((i.kind === 'outage' || i.kind === 'limit') && minutes < CARD_AFTER_MINUTES) return;
  const who = n.companies === 1 ? ` for ${n.name}` : n.companies > 1 ? ` for ${n.companies} companies` : '';
  const waiting = isServiceKind(i.kind) && n.tasks ? ` ${n.tasks} ${n.tasks === 1 ? 'step is' : 'steps are'} waiting and will carry on once it works.` : '';
  await review(isServiceKind(i.kind) ? `connect:${i.service}` : `error:${i.id}`, i.title + (isServiceKind(i.kind) ? '' : who),
    `${i.message.replace(/[.\s]*$/, '.')}${waiting} ${advice(i.kind, i.service)}${i.fix_note ? ` Last time: ${i.fix_note}` : ''}`, { payload: { incidentId: i.id, companyId: n.companies === 1 ? n.company : null } });
}

const LEFT = `exists (select 1 from tasks t where t.incident_id = incidents.id and t.status in ('queued','running','blocked','failed'))`;
/** Close a problem, note how long it lasted, and clear its card. */
async function close(ids: number[], how: 'itself' | 'you' | 'quiet') {
  if (!ids.length) return;
  const done = await q<Incident>(`update incidents set status='resolved', resolved_at=now(), hold_until=null, resolution = case when $2 = 'itself' and touched_at >= opened_at then 'you' else $2 end where id = any($1) and status='open' returning *`, [ids, how]);
  for (const i of done) await q(`insert into incident_events(incident_id,step,outcome,took_seconds) values($1,$2,$3,$4)`, [i.id, i.steps[0] ?? '', `resolved_${i.resolution}`, Math.round((+new Date(i.resolved_at!) - +new Date(i.opened_at)) / 1000)]);
  await q(`update reviews set resolved_at=now(), resolution=$2 where resolved_at is null and (payload->>'incidentId')::int = any($1)`, [ids, how === 'you' ? 'You fixed it' : 'Working again']);
}

/** A step worked. Close what it proves is over, and return the tasks that can carry on because of it. */
export async function stepWorked(t: { id: number; type: string; company_id: number | null }): Promise<number[]> {
  try {
    // The same step for the same company now works, so its earlier failures are out of date.
    await q(`update tasks set status='done', result='Worked on a later try' where status='failed' and incident_id is not null and type=$1 and coalesce(company_id,0)=coalesce($2::int,0) and id <> $3`, [t.type, t.company_id, t.id]);
    const back = (await q<{ id: number }>(`select id from incidents where status='open' and kind in ('connection','limit','outage') and $1 = any(steps) and last_at < (select locked_at from tasks where id=$2)`, [t.type, t.id])).map((x) => x.id);
    const waiting = back.length ? (await q<{ id: number }>(`select id from tasks where status='blocked' and incident_id = any($1)`, [back])).map((x) => x.id) : [];
    await close(back, 'itself');
    await close((await q<{ id: number }>(`select id from incidents where status='open' and kind in ('data','unexpected') and $1 = any(steps) and not ${LEFT}`, [t.type])).map((x) => x.id), 'itself');
    return waiting;
  } catch (e) { console.error('Could not update errors:', (e as Error).message); return []; }
}
/** A service answered outside the queue, for example a web search or a calendar check. */
export async function serviceWorked(service: string) {
  try { await close((await q<{ id: number }>(`select id from incidents where status='open' and service=$1 and kind in ('connection','limit','outage') and not ${LEFT}`, [service])).map((x) => x.id), 'itself'); } catch { /* the log can wait */ }
}

/** Time to try again: let one waiting step through for each problem. If it works, stepWorked frees the rest. */
export async function dueForAnotherTry(): Promise<number[]> {
  const due = await q<{ id: number }>(`update incidents set hold_until=null where status='open' and hold_until <= now() returning id`);
  const out: number[] = [];
  for (const i of due) { const t = await one<{ id: number }>(`select id from tasks where incident_id=$1 and status='blocked' order by id limit 1`, [i.id]); if (t) out.push(t.id); }
  return out;
}
/** Problems with no work attached close by themselves after a day of quiet. Old occurrences are dropped after 90 days. */
export async function tidyErrors() {
  await close((await q<{ id: number }>(`select id from incidents where status='open' and last_at < now() - interval '24 hours' and not ${LEFT}`)).map((x) => x.id), 'quiet');
  for (const i of await q<{ id: number }>(`select id from incidents where status='open' and kind in ('outage','limit') and opened_at < now() - interval '1 hour'`)) await showCard(i.id);
  await q(`delete from incident_events where at < now() - interval '90 days'`);
}

/** Try again now, whatever the wait. Returns the tasks to queue. */
export async function tryNow(o: { id?: number; services?: string[] } = {}): Promise<number[]> {
  const ids = (await q<{ id: number }>(`update incidents set hold_until=null, touched_at=now() where status='open' and ($1::int is null or id=$1) and ($2::text[] is null or service = any($2)) returning id`, [o.id ?? null, o.services ?? null])).map((x) => x.id);
  await q(`update reviews set resolved_at=now(), resolution='Trying again' where resolved_at is null and (payload->>'incidentId')::int = any($1)`, [ids]);
  return (await q<{ id: number }>(`select id from tasks where incident_id = any($1) and status in ('blocked','failed')`, [ids])).map((x) => x.id);
}
/**
 * The person says it is dealt with. What they did is kept, and shown if it ever comes back.
 * Work waiting on a service is never thrown away: it is returned, to be queued again.
 */
export async function markFixed(id: number, note: string): Promise<number[]> {
  if (note) await q('update incidents set fix_note=$2 where id=$1', [id, note]);
  const i = await one<Incident>('select * from incidents where id=$1', [id]);
  if (i && isServiceKind(i.kind)) return tryNow({ id });
  await q(`update tasks set status='done', result='Closed by you' where incident_id=$1 and status in ('blocked','failed')`, [id]);
  await close([id], 'you');
  return [];
}
