/** What happens when a service fails: one problem on record, nothing lost, and work that carries on by itself. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
Object.assign(process.env, { APP_MODE: 'live', SCRAPE_WITH: 'app', PGLITE_DIR: 'memory', DATABASE_URL: '', APP_SECRET: 's', APP_PASSWORD: 'p', AI_API_KEY: '', OPENAI_API_KEY: '', SERPER_API_KEY: 'k', HUBSPOT_TOKEN: 't' });
import { closeDb, one, q } from '@/lib/db';
import { NotConnected, Permanent } from '@/lib/config';
import { classify, fingerprint, markFixed, recordError, scrub, tidyErrors, tryNow } from '@/lib/errors';
import { HttpError, NoAnswer } from '@/lib/connectors/http';
import { searchOrNone } from '@/lib/connectors/sources';
import { drain, housekeeping, pending, retry } from '@/lib/orchestrator';

let hub: 'ok' | 401 | 429 | 500 | 'fields' | 'silent' = 'ok', serper = 200, calls = 0, props = 0;
const J = (b: unknown, status = 200, headers = {}) => new Response(JSON.stringify(b), { status, headers });
beforeAll(async () => {
  vi.stubGlobal('fetch', async (u: any, init: any = {}) => {
    const url = String(u);
    if (url.includes('serper')) return J({ organic: [] }, serper);
    if (!url.includes('hubapi')) throw new Error('Unexpected ' + url);
    calls++;
    if (url.includes('/properties/companies')) { props++; hub = 'ok'; return J({}); }
    if (hub === 'silent') throw new TypeError('fetch failed');
    if (hub === 'fields') return url.includes('search') ? J({ results: [] }) : J({ message: 'Property "growth_ops_status" does not exist' }, 400);
    if (typeof hub === 'number') return J({ message: 'no' }, hub, hub === 429 ? { 'retry-after': '1200' } : {});
    return url.includes('search') ? J({ results: [] }) : J({ id: 'h1' });
  });
  for (const n of ['A', 'B', 'C']) { const c = await one(`insert into companies(name,domain,website) values($1,$2,'https://x.com') returning id`, [n, `${n}.com`]); await q(`insert into activity(company_id,agent,text,to_status) values($1,'t','t','discovered')`, [c.id]); }
});
beforeEach(async () => { hub = 'ok'; serper = 200; calls = 0; await q('delete from incidents'); await q('delete from tasks'); await q('delete from reviews'); await q('delete from crm_log'); });
afterAll(async () => { await closeDb(); vi.unstubAllGlobals(); });
const sync = () => q(`insert into tasks(type,payload,key,company_id) select 'crm.sync', jsonb_build_object('companyId',id), 's'||id, id from companies`);
const cards = async () => q('select * from reviews where resolved_at is null');
const by = async () => Object.fromEntries((await q('select status, count(*)::int n from tasks group by status')).map((r) => [r.status, r.n]));

describe('sorting errors', () => {
  it('tells apart a refused key, a limit, an outage and a dead end', () => {
    const k = (e: unknown) => classify(e).kind;
    expect(k(new HttpError(401, 'HubSpot returned 401', 'HubSpot'))).toBe('connection'); expect(k(new NotConnected('Google', 'x'))).toBe('connection');
    expect(k(new HttpError(403, 'Google Calendar returned 403: rateLimitExceeded', 'Google Calendar'))).toBe('limit'); expect(k(new HttpError(400, 'Serper returned 400: Not enough credits', 'Serper'))).toBe('limit');
    expect(k(new HttpError(503, 'x', 'Hunter'))).toBe('outage'); expect(k(new NoAnswer('Gmail', 'x'))).toBe('outage');
    expect(k(new Permanent('x'))).toBe('data'); expect(k(new TypeError('x is undefined'))).toBe('unexpected'); expect(k(new HttpError(403, 'acme.com returned 403'))).toBe('data');
  });
  it('groups by cause and never stores a key or an address', () => {
    const f = (m: string) => fingerprint(classify(new Permanent(m)), 's');
    expect(f('Company 12 "Acme" failed')).toBe(f('Company 9 "Globex" failed'));
    expect(scrub('postgres://u:pw@h/db Bearer abcdefghijklmnop jo@acme.com')).toBe('postgres://***@h/db Bearer *** (email)');
  });
});

describe('a refused key', () => {
  it('is one problem and one card, holds the rest of the work, and frees all of it when access returns', async () => {
    hub = 401; await sync(); await drain(60_000, 1);
    expect(calls).toBe(1); expect(await by()).toEqual({ blocked: 1, queued: 2 }); // the other two never bothered HubSpot
    expect(await cards()).toHaveLength(1); expect((await cards())[0]).toMatchObject({ kind: 'connect:HubSpot', title: 'HubSpot refused access' });
    expect((await pending()).app).toBe(0); // waiting isn't working
    hub = 'ok'; await housekeeping(); await drain(); expect((await by()).queued).toBeGreaterThan(0); // too soon to try again
    await q(`update incidents set hold_until = now() - interval '1 second'`); await housekeeping(); await drain();
    expect(await q(`select 1 from tasks where type='crm.sync' and status <> 'done'`)).toHaveLength(0);
    expect(await one('select status, resolution, count from incidents')).toEqual({ status: 'resolved', resolution: 'itself', count: 1 });
    expect(await cards()).toHaveLength(0); expect((await one('select outcome from incident_events order by id desc limit 1')).outcome).toBe('resolved_itself');
  });
  it('credits you when you act, and brings your note back if it returns', async () => {
    hub = 401; await sync(); await drain(60_000, 1);
    const i = await one('select id from incidents'); hub = 'ok';
    await retry(await markFixed(i.id, 'Added the missing scope')); await drain();
    expect(await q(`select 1 from tasks where status <> 'done'`)).toHaveLength(0); // waiting work is run, not thrown away
    expect((await one('select resolution from incidents')).resolution).toBe('you');
    hub = 401; await q('delete from crm_log'); await q('delete from tasks'); await sync(); await drain(60_000, 1);
    expect(await one('select opens, status from incidents')).toEqual({ opens: 2, status: 'open' }); expect((await cards())[0].detail).toContain('Last time: Added the missing scope');
  });
  it('waits longer each time it is refused again', async () => {
    hub = 401; await sync(); await drain(60_000, 1);
    const mins = async () => Math.round((await one('select extract(epoch from hold_until - now())::float s from incidents')).s / 60);
    expect(await mins()).toBe(15); await q(`update incidents set hold_until = now() - interval '1 second'`); await housekeeping(); await drain(60_000, 1); expect(await mins()).toBe(60);
  });
});

it('waits as long as a rate limit asks, and does not bother you with it', async () => {
  hub = 429; await sync(); await drain(60_000, 1);
  expect(Math.round((await one('select extract(epoch from hold_until - now())::float s from incidents')).s / 60)).toBe(20); expect(await cards()).toHaveLength(0);
}, 30_000);
it('tries an outage again before waiting, and tells you only if it lasts', async () => {
  hub = 'silent'; await q(`insert into tasks(type,payload,key,company_id) select 'crm.sync', jsonb_build_object('companyId',id), 'o', id from companies limit 1`);
  for (let k = 0; k < 3; k++) { await drain(); await q(`update tasks set run_after=now() where status='queued'`); }
  expect((await q('select outcome from incident_events order by id')).map((e) => e.outcome)).toEqual(['retrying', 'retrying', 'waiting']); expect(await cards()).toHaveLength(0);
  await q(`update incidents set opened_at = now() - interval '2 hours'`); await tidyErrors(); expect((await cards())[0].title).toBe("HubSpot isn't answering");
});
it('adds missing HubSpot fields by itself', async () => {
  hub = 'fields'; props = 0; await sync(); await drain(60_000, 1);
  expect(props).toBeGreaterThan(0); expect(await by()).toEqual({ done: 3 }); expect(await q('select 1 from incidents')).toHaveLength(0);
});
it('carries on without web search, and records that it did', async () => {
  serper = 403; expect(await searchOrNone('x')).toEqual([]);
  expect(await one('select kind, service, status from incidents')).toEqual({ kind: 'connection', service: 'Serper', status: 'open' });
  serper = 200; await searchOrNone('x'); expect((await one('select status from incidents')).status).toBe('resolved');
});
it('stops a step that keeps being cut off', async () => {
  await q(`insert into tasks(type,payload,key,company_id,status,attempts,locked_at) select 'crm.sync', jsonb_build_object('companyId',id), 'z', id, 'running', 5, now() - interval '20 minutes' from companies limit 1`);
  await drain(); expect((await by())).toEqual({ failed: 1 }); expect((await cards())[0].detail).toMatch(/cut off/);
  await retry(await tryNow()); await drain(); expect(await by()).toEqual({ done: 1 }); expect(await cards()).toHaveLength(0);
});
it('closes a one-off after a quiet day', async () => {
  await recordError(new TypeError('boom'), { step: 'app.page /x', doing: 'A page', outcome: 'gave_up' }); await q(`update incidents set last_at = now() - interval '25 hours'`); await tidyErrors();
  expect((await one('select resolution from incidents')).resolution).toBe('quiet');
});
