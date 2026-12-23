/** Live mode against stand-in servers. Checks what is sent to each service, and what happens when one misbehaves. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
vi.mock('node:dns/promises', () => ({ lookup: async (h: string) => [{ address: h === 'evil.com' ? '10.0.0.5' : '93.184.216.34', family: 4 }] }));
Object.assign(process.env, { APP_MODE: 'live', SCRAPE_WITH: 'app', PGLITE_DIR: 'memory', DATABASE_URL: '', APP_SECRET: 's', APP_PASSWORD: 'p', AI_API_KEY: 'k', AI_BASE_URL: 'https://api.deepseek.com', AI_MODEL: 'deepseek-flash', OPENAI_API_KEY: 'emb', SERPER_API_KEY: 'k', HUNTER_API_KEY: 'k', GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's', HUBSPOT_TOKEN: '' });
import { closeDb, one, q } from '@/lib/db';
import { drain, retry, startRun } from '@/lib/orchestrator';
import { finishGoogle } from '@/lib/connectors/google';
import { getPage } from '@/lib/connectors/http';
import { approve } from '@/lib/agents/outreach';
import { pollReplies } from '@/lib/agents/agent';

const calls: { url: string; method: string; body: any }[] = [];
const on = (s: string, m?: string) => calls.filter((c) => c.url.includes(s) && (!m || c.method === m));
let gmail: 'ok' | 'timeout' = 'ok', inbox: any[] = [], events = new Map<string, any>(), failEventOnce = true;
const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const html = (t: string) => new Response(`<html><head><title>Acme</title></head><body>${t}</body></html>`, { headers: { 'content-type': 'text/html' } });

let aiCalls = 0, garbleNext = false;
function ai(body: any): any {
  const sys: string = body.messages[0].content, u: string = body.messages[1].content, all = body.messages.map((m: any) => m.content).join('\n');
  if (sys.includes('funding news')) return { companies: [{ index: 0, company: 'Acme', b2b_software: 'yes', category: 'billing software' }, { index: 0, company: 'Ghostco', b2b_software: 'yes', category: 'x' }] };
  if (sys.includes('A news story is about one company')) return { id: +(u.match(/id="(\d+)" url="https:\/\/acme\.com/)?.[1] ?? 0) || null, sells_audit_readiness: false, reason: 'r' };
  if (sys.includes('sells software to businesses, using only')) return { b2b_software: 'yes', category: 'billing software', description: 'Acme makes billing software.' };
  if (sys.includes('You research companies')) {
    const sec = u.match(/<source id="(\d+)" type="Company website" url="[^"]*security">/);
    const home = u.match(/<source id="(\d+)" type="Company website" url="https:\/\/(?:www\.)?acme\.com\/?">/);
    const base = { b2b_saas: { value: 'unknown', buyer: null, doc: null, quote: null }, certification: { value: 'unknown', name: null, doc: null, quote: null }, stage: { funding_stage: null, open_roles: null, enterprise_tier: null, doc: null, quote: null }, headcount: { value: null, doc: null, quote: null }, evidence: [] as any[], people: [] as any[] };
    if (home) Object.assign(base, { b2b_saas: { value: 'yes', buyer: 'banks', doc: +home[1], quote: 'Acme billing software for enterprise banks' }, people: [{ doc: +home[1], name: 'Made Up', title: 'Chief Compliance Officer' }],
      evidence: [{ doc: +home[1], signal: 'security_buyers', claim: 'Invented', quote: 'We hold FedRAMP authorisation for every agency', strength: 3, why: 'w', job_title: null }] });
    if (sec) Object.assign(base, { certification: { value: 'in_progress', name: 'SOC 2', doc: +sec[1], quote: 'We are preparing for our SOC 2 audit' },
      evidence: [{ doc: +sec[1], signal: 'compliance_intent', claim: 'SOC 2 under way', quote: 'We are preparing for our SOC 2 audit', strength: 3, why: 'w', job_title: null },
        { doc: +sec[1], signal: 'enterprise_pressure', claim: 'Sells to banks', quote: 'Built for enterprise banks everywhere', strength: 3, why: 'w', job_title: null },
        { doc: +sec[1], signal: 'cloud_native', claim: 'On AWS', quote: 'Every system runs in our AWS accounts', strength: 3, why: 'w', job_title: null }] });
    return base;
  }
  if (sys.includes('Compare a drafted sales email')) return { changes: [{ part: 'cta', note: 'Softer ask' }], why: 'Prefers an open question as the ask.' };
  if (sys.includes('List the leaders of one company')) {
    const id = u.match(/id="(\d+)" type="Funding news"/)![1];
    return { people: [{ doc: +id, name: 'Asha Rao', title: 'co-founder and CEO' }, { doc: +id, name: 'Invented Person', title: 'CTO' }, { doc: +id, name: 'Vik Shah', title: 'partner' }] };
  }
  if (sys.includes('research one person')) return { role: null, priorities: [], updates: [] };
  if (sys.includes('first cold email')) return { subject: 'SOC 2 at Acme', greeting: 'Hi Jo,', opening: 'Acme is preparing for its SOC 2 audit.', challenge: 'Gathering evidence by hand takes time.', value: 'Sprinto automates compliance for SaaS companies.', ask: 'Worth a short call?', evidence_used: [1, 999] };
  if (sys.includes('read a reply to a sales email')) {
    const t = u.split('<email').at(-1)!;
    return { intent: /Monday/.test(t) ? 'accepts_time' : 'interested', confidence: 0.95, summary: 'ok', return_date: null, other_contact: null, slot: /Monday/.test(t) ? 1 : null, time: null, timezone_stated: false, questions: [], objection: null };
  }
  if (sys.includes("You are Sprinto's sales agent")) {
    const done = [...u.matchAll(/^\d+\. (\w+): (.*)$/gm)].map((m) => [m[1], m[2]]), last = done.at(-1);
    const req = u.match(/"requested_time":"([^"]+)"/)?.[1];
    const step = (tool: string, x: any = {}) => ({ tool, reason: 'r', start: null, email_kind: null, body: null, times: null, note: null, ...x });
    if (!last) return req ? step('check_calendar', { start: req }) : step('find_open_times');
    if (last[0] === 'check_calendar') return last[1].startsWith('free') ? step('book_meeting', { start: req }) : step('find_open_times');
    if (last[0] === 'book_meeting') return step('send_email', { email_kind: 'confirm' });
    if (last[0] === 'find_open_times') return step('send_email', { email_kind: 'slots', body: 'Glad to hear it.' });
    if (last[0] === 'send_email') return step('update_crm', { note: 'ok' });
    return step('done');
  }
  throw new Error('Unexpected prompt: ' + sys.slice(0, 80) + all.length);
}
let hunterOut = false, loose: any[] = [];
beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const url = String(input), method = init.method ?? 'GET'; let body: any = init.body;
    try { body = JSON.parse(init.body); } catch { /* form or empty */ }
    calls.push({ url, method, body });
    if (url === 'https://api.deepseek.com/chat/completions') {
      aiCalls++;
      if (body.response_format?.type !== 'json_object' || !/json/i.test(body.messages[0].content)) throw new Error('JSON mode not requested properly');
      if (garbleNext) { garbleNext = false; return J({ choices: [{ finish_reason: 'stop', message: { content: '   ' } }] }); } // DeepSeek's known blank answer
      return J({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(ai(body)) } }] });
    }
    if (url.includes('api.openai.com/v1/embeddings')) return J({ data: [{ embedding: Array.from({ length: 1536 }, (_, i) => (i % 7) / 7) }] });
    if (url.includes('techcrunch.com/category/venture')) return new Response('<rss><channel><item><title>Acme raises $20M Series B</title><link>https://techcrunch.com/acme</link><description>Billing software</description></item></channel></rss>');
    if (url.includes('news.google.com')) return new Response('', { status: 503 });
    if (url.includes('techcrunch.com/acme')) return html('<a href="https://www.acme.com">Acme</a>');
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /private');
    if (url.includes('www.acme.com/security') || url.startsWith('https://acme.com/security')) return html('Acme security. We are preparing for our SOC 2 audit. Built for enterprise banks everywhere. Every system runs in our AWS accounts.');
    if (/^https:\/\/(www\.)?acme\.com/.test(url)) return html('Acme billing software for enterprise banks. <a href="/security">Security</a><a href="/private/trust">Trust</a>');
    if (url.includes('greenhouse.io')) return J({}, 404);
    if (url.includes('serper.dev')) return J({ organic: [] });
    if (url.includes('domain-search') && url.includes('beta.io')) return hunterOut ? J({ errors: [{ details: 'usage limit reached' }] }, 429) : J({ data: { emails: [] } });
    if (url.includes('email-finder')) return J({ data: url.includes('Asha') ? { email: 'asha@beta.io', score: 91, verification: { status: 'valid' } } : { email: null } });
    if (/^https:\/\/(www\.)?beta\.io/.test(url)) return html('Beta makes payroll software.');
    if (url.includes('news.test/beta')) return html('Beta raises $9M Series A. "Customers asked for this," said Asha Rao, co-founder and CEO of Beta. Vik Shah, partner at Fund One, led the round.');
    if (url.includes('domain-search')) return J({ data: { emails: [{ value: 'jo@acme.com', first_name: 'Jo', last_name: 'Li', position: 'Head of Compliance', confidence: 95, verification: { status: 'valid' } }] } });
    if (url.includes('oauth2.googleapis.com')) return J({ access_token: 'a', refresh_token: 'refresh-secret', expires_in: 3600, scope: 'gmail.send https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy' });
    if (url.includes('userinfo')) return J({ email: 'lead@sprinto.test' });
    if (url.includes('messages/send')) { if (gmail === 'timeout') throw new DOMException('timed out', 'TimeoutError'); return J({ id: `g${calls.length}`, threadId: 'th1' }); }
    if (url.includes('messages?')) return J({ messages: loose.map((m) => ({ id: m.id })) });
    if (/messages\/l\d/.test(url)) return J(loose.find((m) => url.includes(m.id)));
    if (/threads\/loose/.test(url)) return J({ messages: loose.filter((m) => url.includes(m.threadId)) });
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
it('keeps only evidence that is really on the page, and repairs a blank AI answer', async () => {
  garbleNext = true;
  await startRun('manual', '2026-12-18'); await drain();
  expect((await q('select name from companies')).map((c) => c.name)).toEqual(['Acme']);
  expect((await q('select claim from evidence')).map((e) => e.claim).sort()).toEqual(['On AWS', 'SOC 2 under way', 'Sells to banks']);
  expect((await q('select name from contacts')).map((c) => c.name)).toEqual(['Jo Li']); // "Made Up" isn't on the page
  expect((await one('select status, stage2 from companies')).stage2.total).toBeGreaterThanOrEqual(70);
  expect(on('acme.com/private')).toHaveLength(0);
  expect(on('linkedin')).toHaveLength(0);
  expect((await one('select stats from runs')).stats.sources['Google News'].note).toBeTruthy();
});
it('spends a second run on news it has not read, and goes back in time for it', async () => {
  const before = aiCalls, id = await startRun('manual', '2026-12-19'); await drain();
  const s = (await one('select stats from runs where id=$1', [id])).stats;
  expect(s).toMatchObject({ unread: 0, shortlisted: 0, weeks: 8 }); expect(aiCalls).toBe(before); // nothing new, so nothing spent
  expect(on('paged=8').length).toBeGreaterThan(0); expect(on('serper.dev/news').length).toBeGreaterThan(40);
  expect(on('news.google.com')).toHaveLength(6); // its own feed is only read for the latest week
});
it('drafts without Google, but waits for it before sending', async () => {
  const m = await one(`select * from messages where status='draft'`); expect(m.facts.evidence).not.toContain(999);
  await approve(m.id, m.subject, m.body.replace('Worth a short call?', 'Open to a short call?')); await drain();
  expect((await one('select status from messages where id=$1', [m.id])).status).toBe('approved'); expect(on('messages/send')).toHaveLength(0);
  expect(await one(`select 1 from reviews where kind='connect:Google' and resolved_at is null`)).toBeTruthy();
  await finishGoogle('code'); expect(JSON.stringify((await one(`select value from meta where key='google'`)).value)).not.toContain('refresh-secret');
  await retry('blocked'); await drain();
  expect((await one('select status, simulated from messages where id=$1', [m.id]))).toEqual({ status: 'sent', simulated: false });
  expect(Buffer.from(on('messages/send')[0].body.raw, 'base64url').toString()).toContain('To: jo@acme.com');
  expect((await one('select outcome, embedding is not null e from corrections'))).toEqual({ outcome: 'edited', e: true });
});
it('answers and books on its own, with one event even when the first answer is lost', async () => {
  const say = (id: string, t: string) => ({ id, labelIds: ['INBOX'], internalDate: String(Date.now()), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'jo@acme.com' }, { name: 'Message-ID', value: `<${id}>` }], body: { data: Buffer.from(t).toString('base64url') } } });
  inbox = [say('r1', 'Happy to chat')]; await pollReplies(); await pollReplies(); await drain();
  expect((await one(`select count(*)::int n from messages where direction='in'`)).n).toBe(1);
  expect(on('messages/send')).toHaveLength(2); expect(on('messages/send')[1].body.threadId).toBe('th1'); // the agent offered times without anyone approving
  inbox.push(say('r2', 'Monday works')); await pollReplies(); await drain();
  expect((await one('select status from meetings')).status).toBe('booked'); expect(events.size).toBe(1); // created once, despite the lost answer
  expect(on('/events', 'POST')[0].url).toContain('sendUpdates=all');
  expect(Buffer.from(on('messages/send')[2].body.raw, 'base64url').toString()).toMatch(/Content-Transfer-Encoding/);
  expect((await one('select status from companies')).status).toBe('meeting_booked');
});
it('updates HubSpot once it is connected, without duplicates', async () => {
  process.env.HUBSPOT_TOKEN = 't'; await retry('blocked'); await drain();
  const notes = on('/objects/notes', 'POST').length; expect(notes).toBe(5); expect(on('/objects/meetings', 'POST')).toHaveLength(1);
  await q(`insert into tasks(type,payload,key,company_id) select 'crm.sync', jsonb_build_object('companyId',id), 'again', id from companies`); await drain();
  expect(on('/objects/notes', 'POST')).toHaveLength(notes); expect(on('/crm/v3/objects/companies', 'POST').filter((c) => !c.url.includes('search'))).toHaveLength(1);
});
it('does not resend when Gmail goes quiet', async () => {
  gmail = 'timeout'; const c = await one('select id from companies');
  const { agentSend } = await import('@/lib/agents/outreach'); const id = await agentSend(c.id, 'reply', 'One more thing about the call.');
  const n = on('messages/send').length;
  await drain(); await q(`update tasks set run_after=now() where status='queued'`); await drain();
  expect(on('messages/send')).toHaveLength(n + 1); expect((await one('select status from messages where id=$1', [id])).status).toBe('send_unknown');
});
it('finds the founder in the funding story when Hunter lists nobody, and waits when Hunter is out of credits', async () => {
  const { findContact } = await import('@/lib/agents/contact');
  const id = (await one(`insert into companies(name,domain,website,status) values('Beta','beta.io','https://beta.io','icp_qualified') returning id`)).id;
  await q(`insert into company_sources(company_id,source,title,url) values($1,'TechCrunch','Beta raises $9M Series A','https://news.test/beta')`, [id]);
  hunterOut = true; await expect(findContact(id, null)).rejects.toThrow(/429/); // not "nobody found"
  expect((await one('select status from companies where id=$1', [id])).status).toBe('icp_qualified');
  hunterOut = false; expect(await findContact(id, null)).toBe('Asha Rao, Co-founder and CEO');
  expect((await q('select name, email, source, selected from contacts where company_id=$1', [id]))).toEqual([{ name: 'Asha Rao', email: 'asha@beta.io', source: 'Funding news', selected: true }]);
});
it("matches a bot's answers that come as new, automatic emails, and never guesses between companies", async () => {
  gmail = 'ok'; inbox = []; const { saveSettings } = await import('@/lib/settings'), { matchReply } = await import('@/lib/agents/agent'); await saveSettings({ testInbox: 'sir@test.in' });
  const put = async (name: string) => { const id = (await one(`insert into companies(name,domain,website,status) values($1,$2,'https://x','contacted') returning id`, [name, `${name.toLowerCase()}.test`])).id;
    await q(`insert into contacts(company_id,name,title,email,selected,source) values($1,'A B','CTO','a@b.test',true,'Hunter')`, [id]);
    await q(`insert into messages(company_id,direction,kind,subject,body,status,approved_hash,approved_by,sent_to,provider_id,thread_id,rfc_id,at) values($1,'out','intro',$2,'Hi','sent','h','person','sir@test.in',$3,$4,$5,now() - interval '5 minutes')`, [id, `${name} - audits`, `o-${name}`, `t-${name}`, `<${name}@us>`]); return id; };
  const kite = await put('Kite'), dune = await put('Dune');
  const mail = (id: string, subject: string, body: string, more: any[] = [], extra: any = {}) => ({ id, threadId: `loose-${id}`, internalDate: String(Date.now()), labelIds: ['INBOX'], payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Sir <sir@test.in>' }, { name: 'Subject', value: subject }, { name: 'Auto-Submitted', value: 'auto-replied' }, ...more], body: { data: Buffer.from(body).toString('base64url') } }, ...extra });
  loose = [mail('l3', 'Hello', 'Not sure which one this is'), mail('l2', 'Your email', 'Sounds good', [{ name: 'In-Reply-To', value: '<Dune@us>' }]), mail('l1', 'Re: Kite - audits', 'No thanks')];
  loose.push({ ...mail('l4', 'Accepted: Kite call', 'x'), payload: { mimeType: 'multipart/mixed', headers: [], parts: [{ mimeType: 'text/calendar', body: {} }] } });
  await pollReplies(); await pollReplies();
  const got = await q(`select company_id, provider_id, facts from messages where direction='in' and provider_id like 'l%' order by provider_id`);
  expect(got).toEqual([{ company_id: kite, provider_id: 'l1', facts: { auto: false } }, { company_id: dune, provider_id: 'l2', facts: { auto: false } }]); // not "out of office"
  const { getMeta } = await import('@/lib/db'); expect((await getMeta<any[]>('unmatched'))!.map((x) => x.id)).toEqual(['l3']);
  await matchReply('l3', kite); await pollReplies();
  expect(await getMeta('unmatched')).toEqual([]); expect((await one(`select company_id from messages where provider_id='l3'`)).company_id).toBe(kite);
  await q(`delete from tasks where type='reply.process' and company_id = any($1)`, [[kite, dune]]); loose = []; await saveSettings({ testInbox: '' });
});
