/** Live mode against stand-in servers. Checks what is sent to each service, and what happens when one misbehaves. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
vi.mock('node:dns/promises', () => ({ lookup: async (h: string) => [{ address: h === 'evil.com' ? '10.0.0.5' : '93.184.216.34', family: 4 }] }));
Object.assign(process.env, { APP_MODE: 'live', SCRAPE_WITH: 'app', PGLITE_DIR: 'memory', DATABASE_URL: '', APP_SECRET: 's', APP_PASSWORD: 'p', ANTHROPIC_API_KEY: 'k', SERPER_API_KEY: 'k', HUNTER_API_KEY: 'k', GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's', HUBSPOT_TOKEN: '' });
import { closeDb, one, q } from '@/lib/db';
import { drain, retry, startRun } from '@/lib/orchestrator';
import { finishGoogle } from '@/lib/connectors/google';
import { getPage } from '@/lib/connectors/http';
import { approve } from '@/lib/agents/outreach';
import { pollReplies } from '@/lib/agents/reply';

const calls: { url: string; method: string; body: any }[] = [];
const on = (s: string, m?: string) => calls.filter((c) => c.url.includes(s) && (!m || c.method === m));
let gmail: 'ok' | 'timeout' = 'ok', inbox: any[] = [], events = new Map<string, any>(), failEventOnce = true;
const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const html = (t: string) => new Response(`<html><head><title>Acme</title></head><body>${t}</body></html>`, { headers: { 'content-type': 'text/html' } });

function ai(body: any) {
  const s: string = body.system, u: string = body.messages[0].content;
  if (s.includes('funding news')) return { companies: [{ index: 0, company: 'Acme', b2b_software: 'yes', category: 'billing software' }, { index: 0, company: 'Ghostco', b2b_software: 'yes', category: 'x' }] };
  if (s.includes('sells software to businesses')) return { b2b_software: 'yes', category: 'billing software', description: 'Acme makes billing software.' };
  if (s.includes('You research companies')) {
    const id = Number(u.match(/<source id="(\d+)" type="Company website">\n(?:(?!<\/source>)[\s\S])*SOC 2/)?.[1]);
    return { evidence: [
      { doc: id, signal: 'compliance', claim: 'SOC 2 under way', quote: 'We are preparing for our SOC 2 audit', strength: '3', why: 'w', job_title: null },
      { doc: id, signal: 'enterprise', claim: 'Sells to banks', quote: 'Built for enterprise banks everywhere', strength: '3', why: 'w', job_title: null },
      { doc: id, signal: 'security', claim: 'Invented', quote: 'We hold ISO 27001 and FedRAMP certification', strength: '3', why: 'w', job_title: null }],
      people: [{ doc: id, name: 'Made Up', title: 'Chief Compliance Officer' }] };
  }
  if (s.includes('You write first emails')) return { subject: 'SOC 2 at Acme', greeting: 'Hi Jo,', opening: 'Acme is preparing for its SOC 2 audit.', challenge: 'Gathering evidence by hand takes time.', value: 'Sprinto automates compliance for SaaS companies.', ask: 'Worth a short call?', evidence_used: [1, 999] };
  const t = u.split('<email').at(-1)!;
  return { intent: /Monday/.test(t) ? 'accepts_time' : 'interested', confidence: 0.95, summary: 'ok', return_date: null, other_contact: null, slot: /Monday/.test(t) ? 1 : null, time: null, timezone_stated: false, question: null, answer: null, fact: null };
}
beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const url = String(input), method = init.method ?? 'GET'; let body: any = init.body;
    try { body = JSON.parse(init.body); } catch { /* form or empty */ }
    calls.push({ url, method, body });
    if (url.includes('api.anthropic.com')) return J({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(ai(body)) }] });
    if (url.includes('techcrunch.com/category/venture')) return new Response('<rss><channel><item><title>Acme raises $20M Series B</title><link>https://techcrunch.com/acme</link><description>Billing software</description></item></channel></rss>');
    if (url.includes('news.google.com')) return new Response('', { status: 503 });
    if (url.includes('techcrunch.com/acme')) return html('<a href="https://www.acme.com">Acme</a>');
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    if (url.includes('www.acme.com/security') || url.startsWith('https://acme.com/security')) return html('Acme security. We are preparing for our SOC 2 audit. Built for enterprise banks everywhere.');
    if (/^https:\/\/(www\.)?acme\.com/.test(url)) return html('Acme billing software <a href="/security">Security</a><a href="/private/trust">Trust</a>');
    if (url.includes('greenhouse.io')) return J({}, 404);
    if (url.includes('serper.dev')) return J({ organic: [] });
    if (url.includes('domain-search')) return J({ data: { emails: [{ value: 'jo@acme.com', first_name: 'Jo', last_name: 'Li', position: 'Head of Compliance', confidence: 95, verification: { status: 'valid' } }] } });
    if (url.includes('oauth2.googleapis.com')) return J({ access_token: 'a', refresh_token: 'refresh-secret', expires_in: 3600, scope: 'gmail.send https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy' });
    if (url.includes('userinfo')) return J({ email: 'lead@sprinto.test' });
    if (url.includes('messages/send')) { if (gmail === 'timeout') throw new DOMException('timed out', 'TimeoutError'); return J({ id: `g${calls.length}`, threadId: 'th1' }); }
    if (url.includes('/threads/')) return J({ messages: inbox });
    if (url.includes('freeBusy')) return J({ calendars: { primary: { busy: [] } } });
    if (url.includes('/events')) {
      if (method === 'GET') return J(events.get(url.split('/').at(-1)!));
      if (events.has(body.id)) return J({ error: 'exists' }, 409);
      events.set(body.id, { id: body.id, htmlLink: 'https://calendar.google.com/x' });
      if (failEventOnce) { failEventOnce = false; throw new Error('connection reset'); } // created, but we never heard back
      return J(events.get(body.id));
    }
    if (url.includes('companies/search')) return J({ results: [] });
    if (url.includes('batch/upsert')) return J({ results: [{ id: 'c1' }] });
    if (url.includes('hubapi.com')) return J({ id: 'h1' });
    throw new Error('Unexpected call ' + url);
  });
});
afterAll(async () => { await closeDb(); vi.unstubAllGlobals(); });

it('never fetches private addresses', async () => {
  await expect(getPage('http://evil.com/')).rejects.toThrow(/public/); await expect(getPage('http://169.254.169.254/latest')).rejects.toThrow(/public/); await expect(getPage('http://[::1]/')).rejects.toThrow(/public/);
});
it('keeps only evidence that is really on the page', async () => {
  await startRun('manual', '2026-12-18'); await drain();
  expect((await q('select name from companies')).map((c) => c.name)).toEqual(['Acme']);
  expect((await q('select claim from evidence')).map((e) => e.claim).sort()).toEqual(['SOC 2 under way', 'Sells to banks']);
  expect((await q('select name from contacts')).map((c) => c.name)).toEqual(['Jo Li']);
  expect(on('acme.com/private')).toHaveLength(0);
  expect((await one('select stats from runs')).stats.sources['Google News'].note).toBeTruthy();
  expect(calls.every((c) => !c.url.includes('api_key'))).toBe(true);
});
it('drafts without Google, but waits for it before sending', async () => {
  const m = await one(`select * from messages where status='draft'`); expect(m.facts.evidence).not.toContain(999);
  await approve(m.id, m.subject, m.body); await drain();
  expect((await one('select status from messages where id=$1', [m.id])).status).toBe('approved'); expect(on('messages/send')).toHaveLength(0);
  expect(await one(`select 1 from reviews where kind='connect:Google' and resolved_at is null`)).toBeTruthy();
  await finishGoogle('code'); expect(JSON.stringify((await one(`select value from meta where key='google'`)).value)).not.toContain('refresh-secret');
  await retry('blocked'); await drain();
  expect((await one('select status, simulated from messages where id=$1', [m.id]))).toEqual({ status: 'sent', simulated: false });
  expect(Buffer.from(on('messages/send')[0].body.raw, 'base64url').toString()).toContain('To: jo@acme.com');
});
it('books one event even when the first answer is lost', async () => {
  const say = (id: string, t: string) => ({ id, labelIds: ['INBOX'], internalDate: String(Date.now()), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'jo@acme.com' }, { name: 'Message-ID', value: `<${id}>` }], body: { data: Buffer.from(t).toString('base64url') } } });
  inbox = [say('r1', 'Happy to chat')]; await pollReplies(); await pollReplies(); await drain();
  expect((await one(`select count(*)::int n from messages where direction='in'`)).n).toBe(1);
  const s = await one(`select * from messages where kind='slots'`); await approve(s.id, s.subject, s.body); await drain();
  expect(on('messages/send')[1].body.threadId).toBe('th1');
  inbox.push(say('r2', 'Monday works')); await pollReplies(); await drain();
  expect((await one('select status from meetings')).status).toBe('agreed'); // first try failed, so it isn't called booked
  await q(`update tasks set run_after=now() where status='queued'`); await drain();
  expect((await one('select status from meetings')).status).toBe('booked'); expect(events.size).toBe(1);
  expect(on('/events', 'POST')[0].url).toContain('sendUpdates=all');
});
it('updates HubSpot once it is connected, without duplicates', async () => {
  process.env.HUBSPOT_TOKEN = 't'; await retry('blocked'); await drain();
  const notes = on('/objects/notes', 'POST').length; expect(notes).toBe(4); expect(on('/objects/meetings', 'POST')).toHaveLength(1);
  await q(`insert into tasks(type,payload,key,company_id) select 'crm.sync', jsonb_build_object('companyId',id), 'again', id from companies`); await drain();
  expect(on('/objects/notes', 'POST')).toHaveLength(notes); expect(on('/crm/v3/objects/companies', 'POST').filter((c) => !c.url.includes('search'))).toHaveLength(1);
});
it('does not resend when Gmail goes quiet', async () => {
  gmail = 'timeout'; const c = await one('select id from companies');
  const { draftReply } = await import('@/lib/agents/outreach'); const id = await draftReply(c.id, 'One more thing', 'reply', 'x1');
  const m = await one('select * from messages where id=$1', [id]), n = on('messages/send').length;
  await approve(m.id, m.subject, m.body); await drain(); await q(`update tasks set run_after=now() where status='queued'`); await drain();
  expect(on('messages/send')).toHaveLength(n + 1); expect((await one('select status from messages where id=$1', [id])).status).toBe('send_unknown');
});
