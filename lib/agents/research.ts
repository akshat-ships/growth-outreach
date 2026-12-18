/** Agent 2, Company Research. Reads sources, keeps quotes, and records what could not be read. */
import { isDemo, keys } from '../config';
import { j, one, q, tx } from '../db';
import { classifySite, extractEvidence, type Doc } from '../ai';
import { getPage, type Page } from '../connectors/http';
import { greenhouse, search, type Job } from '../connectors/sources';
import { demoG2, demoJobs, demoPages } from '../demo/data';
import { norm, normName, quoteIn } from '../rules/domain';
import { stage1, stageInText } from '../rules/stage1';
import { company, dedupeKey, enqueue, log, setStatus, type Company } from './memory';

export const SOURCES = ['Company website', 'Greenhouse', 'G2', 'Indeed', 'Wellfound'] as const;
type State = 'found' | 'nothing_found' | 'blocked' | 'not_connected' | 'error';
const USEFUL = /(security|trust|complian|privacy|enterprise|customers?|pricing|about|team|leadership|careers?|jobs|company)/i;
const JOB = /(security|complian|governance|\bgrc\b|risk|trust|privacy|audit|enterprise|soc 2|iso 27001)/i;

export async function research(companyId: number, runId: number | null): Promise<string> {
  let c = await company(companyId);
  if (['not_a_fit', 'discovered', 'needs_review', 'icp_qualified', 'contact_identified', 'contact_unavailable'].includes(c.status)) await setStatus(companyId, 'researching', 'Research started', 'Company research');
  const docs: Doc[] = [];
  const add = (source: string, url: string, text: string, basis: Doc['basis'] = 'page') => { if (text.trim()) docs.push({ id: docs.length + 1, source, url, text, basis }); };
  const check = (source: string, state: State, detail: string, url?: string) =>
    q(`insert into source_checks(company_id,source,state,detail,url) values($1,$2,$3,$4,$5) on conflict(company_id,source) do update set state=$3, detail=$4, url=$5, checked_at=now()`, [companyId, source, state, detail, url ?? null]);

  const pages = await website(c, check);
  for (const p of pages) add('Company website', p.url, p.text.slice(0, 6000));
  if (pages[0]) c = await describe(c, pages[0]);
  await jobs(c, pages, add, check);
  await snippets(c, add, check);

  if (docs.length) {
    const r = await extractEvidence(c.name, docs);
    let kept = 0;
    await tx(async () => {
      await q(`delete from evidence where company_id=$1 and basis <> 'manual'`, [companyId]);
      for (const e of r.evidence) {
        const d = docs.find((x) => x.id === e.doc);
        if (!d || !quoteIn(e.quote, d.text)) continue; // a quote we can't find in the source is not evidence
        const jobTitle = e.signal === 'hiring' ? e.job_title ?? d.text.split('\n')[0].slice(0, 120) : null;
        const res = await q(`insert into evidence(company_id,signal,claim,quote,why,job_title,source,url,basis,strength,dedupe) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
          [companyId, e.signal, e.claim.slice(0, 300), e.quote.trim().slice(0, 600), e.why.slice(0, 400), jobTitle, d.source, d.url, d.basis, Number(e.strength), dedupeKey(e.signal, e.quote)]);
        kept += res.length;
      }
      for (const p of r.people) {
        const d = docs.find((x) => x.id === p.doc);
        if (d && norm(d.text).includes(norm(p.name)) && norm(d.text).includes(norm(p.title))) // both must be written there
          await q(`insert into contacts(company_id,name,title,source,source_url) values($1,$2,$3,$4,$5) on conflict(company_id, lower(name)) do update set title=excluded.title, source=excluded.source, source_url=excluded.source_url`, [companyId, p.name, p.title, d.source, d.url]);
      }
    });
    await log('Company research', `Read ${docs.length} documents and kept ${kept} pieces of evidence`, { companyId, runId });
  }
  await q('update companies set researched_at=now(), updated_at=now() where id=$1', [companyId]);
  await enqueue('company.qualify', { companyId }, { companyId, runId });
  return `${docs.length} documents read`;
}

type Check = (s: string, st: State, d: string, u?: string) => Promise<unknown>;
async function website(c: Company, check: Check): Promise<Page[]> {
  try {
    if (isDemo()) { const p = demoPages(c.domain); await check('Company website', 'found', `${p.length} pages read`, c.website); return p; }
    const home = await getPage(c.website), seen = new Set([home.url.replace(/\/$/, '')]);
    const links = home.links.filter((l) => { try { const u = new URL(l.href); return u.hostname.endsWith(c.domain) && USEFUL.test(u.pathname + ' ' + l.text) && !/\.(pdf|png|jpg|zip)$/i.test(u.pathname); } catch { return false; } })
      .map((l) => l.href.split('#')[0].replace(/\/$/, ''))
      .sort((a, b) => Number(/secur|trust|complian/i.test(b)) - Number(/secur|trust|complian/i.test(a)) || a.length - b.length);
    const rest: Page[] = [];
    for (const u of links) { if (seen.has(u) || rest.length >= 7) continue; seen.add(u); try { rest.push(await getPage(u)); } catch { /* one missing page is fine */ } }
    await check('Company website', 'found', `${rest.length + 1} pages read`, home.url);
    return [home, ...rest];
  } catch (e: any) { await check('Company website', /not to read|403|401/.test(e.message) ? 'blocked' : 'error', String(e.message).slice(0, 200), c.website); return []; }
}

/** Fill in what the company does, and complete Stage 1 for companies the Growth Lead added by hand. */
async function describe(c: Company, home: Page): Promise<Company> {
  if (c.description && c.category && c.stage1?.category?.ok != null) return c;
  const s = await classifySite(c.name, home.text), ok = s.b2b_software === 'unclear' ? null : s.b2b_software === 'yes';
  let stage = c.stage;
  if (!stage && !isDemo() && keys.serper()) {
    // Only a result that names the company and a round counts.
    const h = (await search(`"${c.name}" ${c.domain} raises Series funding round`, 6)).find((x) => normName(x.title + x.snippet).includes(normName(c.name)) && /^Series/.test(stageInText(x.title) ?? ''));
    if (h) { stage = stageInText(h.title); await q(`insert into company_sources(company_id,source,title,url,snippet) values($1,'Web search',$2,$3,$4) on conflict do nothing`, [c.id, h.title, h.link, h.snippet]); }
  }
  const s1 = c.stage1?.outcome === 'pass' ? c.stage1 : { ...stage1(stage, ok, s.category), reason: c.stage1?.reason ?? '' };
  await q(`update companies set description=coalesce(description,$2), category=coalesce(category,$3), stage=$4, stage1=$5, stage_verified=stage_verified or $6 where id=$1`, [c.id, s.description || null, s.category, stage, j(s1), !!stage]);
  return company(c.id);
}

async function jobs(c: Company, pages: Page[], add: (s: string, u: string, t: string, b?: Doc['basis']) => void, check: Check) {
  try {
    const tokens = pages.flatMap((p) => p.links).map((l) => l.href.match(/greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/)?.[1]).filter((x): x is string => !!x && x !== 'embed');
    const b = isDemo() ? demoJobs(c.domain) : await greenhouse([...tokens, c.domain.split('.')[0], normName(c.name)], c.name);
    if (!b) return void (await check('Greenhouse', 'nothing_found', 'No public Greenhouse job board found for this company'));
    const use = b.jobs.filter((x: Job) => JOB.test(x.title)).concat(b.jobs.filter((x) => !JOB.test(x.title) && /soc 2|iso 27001|enterprise|complian/i.test(x.text))).slice(0, 8);
    for (const x of use) add('Greenhouse', x.url, `${x.title}\n${x.location}\n${x.text}`.slice(0, 3500));
    await check('Greenhouse', 'found', `${b.jobs.length} open roles, ${use.length} worth reading`, b.url);
  } catch (e: any) { await check('Greenhouse', 'error', String(e.message).slice(0, 200)); }
}

async function snippets(c: Company, add: (s: string, u: string, t: string, b?: Doc['basis']) => void, check: Check) {
  const plan: [string, string][] = [
    ['G2', `site:g2.com/products "${c.name}" reviews`], ['Indeed', `site:indeed.com "${c.name}" (security OR compliance) job`], ['Wellfound', `site:wellfound.com "${c.name}" (security OR compliance OR jobs)`]];
  for (const [name, query] of plan) {
    if (isDemo()) {
      const t = name === 'G2' ? demoG2(c.domain) : null;
      if (t) { add(name, `https://demo.example/g2/${c.domain}`, t, 'snippet'); await check(name, 'found', 'Demo search result', `https://demo.example/g2/${c.domain}`); }
      else await check(name, 'nothing_found', 'No demo result for this company');
      continue;
    }
    if (!keys.serper()) { await check(name, 'not_connected', 'Needs a web search key, or paste what you find'); continue; }
    try {
      const hits = (await search(query, 5)).filter((h) => normName(h.title + h.snippet).includes(normName(c.name))).slice(0, 3);
      for (const h of hits) add(name, h.link, `${h.title}\n${h.snippet}`, 'snippet');
      await check(name, hits.length ? 'found' : 'nothing_found', hits.length ? `${hits.length} search results. The pages themselves were not opened` : 'Search returned nothing for this company', hits[0]?.link);
    } catch (e: any) { await check(name, 'error', String(e.message).slice(0, 200)); }
  }
}

/** Evidence the Growth Lead pastes in. It is trusted, marked as hers, and kept through re-research. */
export async function addManualEvidence(companyId: number, e: { signal: string; claim: string; quote: string; source: string; url: string | null; strength: number }) {
  await one(`insert into evidence(company_id,signal,claim,quote,source,url,basis,strength,dedupe,why) values($1,$2,$3,$4,$5,$6,'manual',$7,$8,'Added by you') on conflict do nothing returning id`,
    [companyId, e.signal, e.claim, e.quote, e.source, e.url, e.strength, dedupeKey('manual', e.signal, e.claim, e.quote)]);
  await log('Company research', `Evidence added by hand: ${e.claim}`, { companyId, by: 'person' });
  await enqueue('company.qualify', { companyId }, { companyId });
}
