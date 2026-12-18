/** Who does what when scraping lives on GitHub Actions. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
Object.assign(process.env, { APP_MODE: 'live', SCRAPE_WITH: '', PGLITE_DIR: 'memory', DATABASE_URL: '', GH_REPO: 'me/growth-ops', GH_TOKEN: 'tok', HUBSPOT_TOKEN: '', ANTHROPIC_API_KEY: 'k', SERPER_API_KEY: '', HUNTER_API_KEY: '' });
import { closeDb, one, q } from '@/lib/db';
import { drain, localSchedule, pending, PREPARE, SCRAPE, startRun, wakeScraper } from '@/lib/orchestrator';
import { requireScraper } from '@/lib/connectors/github';
let calls: { url: string; body: any; auth: string }[] = [], status = 200;
beforeAll(() => { vi.stubGlobal('fetch', async (u: any, i: any = {}) => { calls.push({ url: String(u), body: i.body && JSON.parse(i.body), auth: i.headers?.authorization }); return new Response(JSON.stringify({ workflow_run_id: 1 }), { status }); }); });
afterAll(async () => { await closeDb(); vi.unstubAllGlobals(); });

it('explains what is missing before queueing', () => {
  expect(requireScraper).toThrow(/cannot reach the built-in database/);
  process.env.DATABASE_URL = 'postgres://x'; process.env.GH_TOKEN = ''; expect(requireScraper).toThrow(/GH_TOKEN/);
  process.env.GH_TOKEN = 'tok'; expect(requireScraper).not.toThrow(); process.env.DATABASE_URL = '';
});
it('leaves scraping to GitHub and asks for it once', async () => {
  expect(await wakeScraper()).toBe(''); expect(calls).toHaveLength(0);
  await startRun('websites', '2026-12-18', ['acme.com']);
  expect(await drain()).toBe(0);
  expect((await one('select status from tasks')).status).toBe('queued');
  expect(await pending()).toEqual({ app: 0, github: 1 });
  expect(await wakeScraper()).toContain('GitHub Actions');
  expect(calls).toEqual([{ url: 'https://api.github.com/repos/me/growth-ops/actions/workflows/scrape.yml/dispatches', body: { ref: 'main' }, auth: 'Bearer tok' }]);
});
it('keeps the work when GitHub refuses', async () => {
  status = 403; await expect(wakeScraper()).rejects.toThrow(/queued, but GitHub Actions could not be started/); status = 200;
  expect((await one(`select count(*)::int n from tasks where status='queued'`)).n).toBe(1);
});
it('does not run the morning discovery twice', async () => {
  await localSchedule(new Date('2026-12-21T08:30:00+05:30')); expect((await one(`select count(*)::int n from runs where trigger='schedule'`)).n).toBe(0);
});
it('gives the job scraping and drafting, never sending', async () => {
  expect([...SCRAPE, ...PREPARE].filter((t) => /send|book|crm|reply|schedule/.test(t))).toEqual([]);
  await q(`insert into tasks(type,payload,key) values('outreach.send','{"messageId":1}','s')`);
  await drain(5000, 1, [...SCRAPE, ...PREPARE]);
  expect((await one(`select status from tasks where type='outreach.send'`)).status).toBe('queued');
  expect((await one(`select status from tasks where type='discovery.run'`)).status).toBe('done');
});
