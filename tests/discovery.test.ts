/** Replays the problems seen on the live site: Serper's free plan, wrong websites, and rounds the story leaves out. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }] }));
Object.assign(process.env, { APP_MODE: 'live', SCRAPE_WITH: 'app', PGLITE_DIR: 'memory', DATABASE_URL: '', APP_SECRET: 's', APP_PASSWORD: 'p', AI_API_KEY: 'k', AI_BASE_URL: 'https://ai.test', AI_MODEL: 'm', SERPER_API_KEY: 'k', HUNTER_API_KEY: '', OPENAI_API_KEY: '' });
import { closeDb, one, q } from '@/lib/db';
import { discover } from '@/lib/agents/discovery';
import { plainQuery } from '@/lib/connectors/sources';

const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const page = (t: string) => new Response(`<html><head><title>x</title></head><body>${t}</body></html>`, { headers: { 'content-type': 'text/html' } });
const asked: any[] = [];
const SITES: Record<string, string> = { 'towni.io': 'Towni town guide app for tourists', 'town.com': 'Town: AI assistants for teams', 'comply.com': 'Comply gets you SOC 2 ready', 'mist.com': 'Mist billing software' };
beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const u = new URL(String(input)); let b: any = {}; try { b = JSON.parse(init.body); } catch { /* none */ }
    if (u.hostname === 'ai.test') {
      const sys = b.messages[0].content, m: string = b.messages[1].content, out = (x: unknown) => J({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(x) } }] });
      if (sys.includes('funding news')) { const at = (t: string) => +(m.match(new RegExp(`index="(\\d+)">\\n${t}`))?.[1] ?? 99);
        return out({ companies: [['Mist', 'billing software'], ['Comply', 'compliance automation']].map(([c, k]) => ({ index: at(c), company: c, b2b_software: 'yes', category: k })) }); }
      if (sys.includes('A news story is about one company')) {
        const name = m.match(/Company: (.*)/)![1], want = { Town: 'town.com', Comply: 'comply.com', Mist: 'mist.com' }[name];
        return out({ id: +(m.match(new RegExp(`id="(\\d+)" url="https://${want}"`))?.[1] ?? 0) || null, sells_audit_readiness: name === 'Comply', reason: 'r' });
      }
      throw new Error('prompt ' + sys.slice(0, 60));
    }
    if (u.hostname === 'google.serper.dev') {
      asked.push({ path: u.pathname, ...b });
      if (b.num > 10 || /["()]|\bOR\b|site:/.test(b.q)) return J({ message: 'Query pattern not allowed for free accounts.', statusCode: 400 }, 400);
      if (u.pathname === '/news') return J({ news: [{ title: 'Mist raises $12M for billing', link: 'https://news.test/mist', snippet: 'Funding for Mist' }, { title: 'Comply raises $9M Series A', link: 'https://news.test/comply', snippet: '' }] });
      if (/^Mist raises/.test(b.q)) return J({ organic: [{ title: 'Mist lands $12M Series B', link: 'https://other.test/mist', snippet: '' }, { title: 'Optimist raises Series F', link: 'https://o.test', snippet: '' }] });
      return J({ organic: [] });
    }
    if (u.pathname === '/robots.txt') return new Response('', { status: 404 });
    if (u.hostname === 'news.test') return page('A story about funding.');
    const site = SITES[u.hostname]; if (site) return page(site);
    return new Response('', { status: 404 });
  });
});
afterAll(async () => { await closeDb(); vi.unstubAllGlobals(); });

it('puts right what earlier runs got wrong, and finds the round the story left out', async () => {
  const old = (await one(`insert into runs(trigger,day) values('manual','2026-12-20') returning id`)).id;
  const town = (await one(`insert into companies(name,domain,website,status,stage,category,run_id) values('Town','towni.io','https://towni.io','not_a_fit','Series B','AI assistant',$1) returning id`, [old])).id;
  await q(`insert into company_sources(company_id,source,title,url) values($1,'TechCrunch','Town raises $108M Series B for AI assistants','https://news.test/town')`, [town]);
  await q(`insert into evidence(company_id,signal,claim,quote,source,basis,strength,dedupe) values($1,'growth','Tourists','x','Company website','page',1,'d')`, [town]);
  const run = (await one(`insert into runs(trigger,day) values('manual','2026-12-23') returning id`)).id;
  await discover(run);
  expect(await one('select domain, site_checked from companies where id=$1', [town])).toEqual({ domain: 'town.com', site_checked: true });
  expect(await q('select 1 from evidence where company_id=$1', [town])).toHaveLength(0); // it described another company
  expect(await one(`select 1 x from tasks where type='company.research' and company_id=$1`, [town])).toBeTruthy();
  const c = Object.fromEntries((await q('select name, stage, outcome, reason from candidates where run_id=$1', [run])).map((x) => [x.name, x]));
  expect(c.Mist).toMatchObject({ stage: 'Series B', outcome: 'shortlisted' }); // not Series F, which was another company
  expect(c.Comply).toMatchObject({ outcome: 'rejected', reason: 'Sells the same thing as Sprinto' });
  const s = (await one('select stats from runs where id=$1', [run])).stats;
  expect(s.fixed).toEqual([{ name: 'Town', from: 'towni.io', to: 'town.com' }]); expect(s.sources['News search'].note).toBeUndefined();
});
it('asks Serper only what its free plan allows, after one refusal', () => {
  expect(asked.every((a) => !a.num || a.num <= 10)).toBe(true);
  const refused = asked.filter((a) => /["()]|\bOR\b|site:/.test(a.q)).length; expect(refused).toBeLessThan(15); expect(asked.length - refused).toBeGreaterThan(50);
  expect(plainQuery('"Acme" (founder OR CEO) -site:linkedin.com')).toBe('Acme founder CEO');
});
