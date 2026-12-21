/**
 * Agent 2, Company Research, following the Session 2 evidence map.
 * Read the homepage, fill named facts, and fetch a specific page only for a fact that is still missing.
 * At most 4 fetches beyond the homepage. Two answers end the assessment early: already certified, or not B2B.
 */
import { isDemo, keys } from '../config';
import { j, one, q, tx } from '../db';
import { classifySite, readCompany, type CompanyRead, type Doc } from '../ai';
import { getPage, type Page } from '../connectors/http';
import { greenhouse, search, searchOrNone } from '../connectors/sources';
import { demoG2, demoJobs, demoPage } from '../demo/data';
import { norm, normName, quoteIn } from '../rules/domain';
import { stage1, stageInText } from '../rules/stage1';
import { stageKnown, type Facts } from '../rules/stage2';
import { settings } from '../settings';
import { company, dedupeKey, enqueue, log, setStatus, type Company } from './memory';

export const SOURCES = ['Company website', 'Greenhouse', 'G2', 'Indeed', 'Wellfound'] as const;
export const MAX_FETCHES = 4;
type State = 'found' | 'nothing_found' | 'blocked' | 'not_connected' | 'error';
const JOB = /(security|complian|governance|\bgrc\b|risk|trust|privacy|audit|soc 2|iso 27001)/i;

/** The evidence map: for each missing fact, where to look and how many fetches it is worth. */
export const MAP = [
  { fact: 'certification', question: 'Already certified?', paths: ['/security', '/trust', '/compliance'], limit: 1 },
  { fact: 'b2b_saas', question: 'B2B SaaS?', paths: ['/about', '/product', '/company'], limit: 1 },
  { fact: 'stage', question: 'Right stage?', paths: ['greenhouse', '/careers', '/pricing', '/customers'], limit: 2 },
] as const;
type Trail = { question: string; looked: string; found: boolean };

export async function research(companyId: number, runId: number | null): Promise<string> {
  let c = await company(companyId);
  if (['not_a_fit', 'discovered', 'needs_review', 'icp_qualified', 'contact_identified', 'contact_unavailable'].includes(c.status)) await setStatus(companyId, 'researching', 'Research started', 'Company research');
  const s = await settings();
  const docs: Doc[] = [], trail: Trail[] = [], reads: CompanyRead[] = [];
  const check = (source: string, state: State, detail: string, url?: string) =>
    q(`insert into source_checks(company_id,source,state,detail,url) values($1,$2,$3,$4,$5) on conflict(company_id,source) do update set state=$3, detail=$4, url=$5, checked_at=now()`, [companyId, source, state, detail, url ?? null]);
  const add = (source: string, url: string, text: string, basis: Doc['basis'] = 'page') => { const d = { id: docs.length + 1, source, url, text: text.slice(0, 6000), basis }; if (text.trim()) docs.push(d); return d; };
  const product = s.productFacts[0];

  // Step 1: the homepage.
  let home: Page | null = null;
  try { home = isDemo() ? demoPage(c.website) : await getPage(c.website); add('Company website', home.url, home.text); }
  catch (e: any) { await check('Company website', /not to read|403|401/.test(e.message) ? 'blocked' : 'error', String(e.message).slice(0, 200), c.website); }
  // A funding stage named in the news is already a verified answer to "right stage?".
  let facts: Facts = c.stage && c.stage_verified ? { stage: { funding_stage: c.stage } } : {};
  if (home) {
    c = await describe(c, home);
    reads.push(await readCompany(c.name, docs, product));
    facts = merge(facts, reads[0], docs);
  }

  // Step 2: the loop. Fetch only what the next missing fact needs, within its limit.
  let fetches = 0;
  const used: Record<string, number> = {}, tried = new Set<string>();
  while (home && fetches < MAX_FETCHES && !stop(facts)) {
    const need = MAP.find((m) => missing(facts, m.fact) && (used[m.fact] ?? 0) < m.limit);
    if (!need) break;
    used[need.fact] = (used[need.fact] ?? 0) + 1; fetches++;
    const before = docs.length;
    const looked = await fetchFor(c, need.paths, home, tried, add);
    const fresh = docs.slice(before);
    if (fresh.length) { const r = await readCompany(c.name, fresh, product); reads.push(r); facts = merge(facts, r, docs, fresh.some((d) => /\/(security|trust|compliance)\b/.test(d.url))); }
    trail.push({ question: need.question, looked, found: !missing(facts, need.fact) });
  }
  if (home) await check('Company website', 'found', `Homepage plus ${docs.filter((d) => d.source === 'Company website').length - 1} more pages`, home.url);
  else if (!docs.length) { /* recorded above */ }

  // Step 3: what is still unknown after the limit, per the map's "if unanswered" column.
  if (home && facts.certification?.value === undefined) facts.certification = { value: 'unknown' };
  if (home && !facts.certification?.trust_page_read && facts.certification?.value === 'none') facts.certification = { ...facts.certification, value: 'unknown' };
  facts.funded_months_ago = await fundedMonthsAgo(companyId);

  // Step 4: second-hand sources, only for companies still in the running.
  if (home && !stop(facts)) {
    const before = docs.length;
    await snippets(c, add, check);
    if (docs.length > before) reads.push(await readCompany(c.name, docs.slice(before), product));
  }
  if (!docs.some((d) => d.source === 'Greenhouse')) await check('Greenhouse', 'nothing_found', 'Not needed, or no public Greenhouse board for this company');

  // Step 5: keep only evidence whose quote is really in its source.
  let kept = 0;
  await tx(async () => {
    await q(`delete from evidence where company_id=$1 and basis <> 'manual'`, [companyId]);
    for (const r of reads) for (const e of r.evidence) {
      const d = docs.find((x) => x.id === e.doc);
      if (!d || !quoteIn(e.quote, d.text)) continue;
      const res = await q(`insert into evidence(company_id,signal,claim,quote,why,job_title,source,url,basis,strength,dedupe) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
        [companyId, e.signal, e.claim.slice(0, 300), e.quote.trim().slice(0, 600), e.why.slice(0, 400), e.job_title, d.source, d.url, d.basis, Math.max(1, Math.min(3, Math.round(e.strength))), dedupeKey(e.signal, e.quote)]);
      kept += res.length;
    }
    for (const r of reads) for (const p of r.people) {
      const d = docs.find((x) => x.id === p.doc);
      if (d && d.source === 'Company website' && norm(d.text).includes(norm(p.name)) && norm(d.text).includes(norm(p.title)))
        await q(`insert into contacts(company_id,name,title,source,source_url) values($1,$2,$3,'Company website',$4) on conflict(company_id, lower(name)) do update set title=excluded.title, source_url=excluded.source_url`, [companyId, p.name, p.title, d.url]);
    }
    await q('update companies set facts=$2, fetches=$3, researched_at=now(), updated_at=now() where id=$1', [companyId, j({ ...facts, trail }), fetches]);
  });
  await log('Company research', `Read the homepage and ${fetches} more ${fetches === 1 ? 'page' : 'pages'}${stop(facts) ? `, then stopped: ${stop(facts) === 'certified' ? 'already certified' : 'not B2B'}` : ''}. Kept ${kept} pieces of evidence.`, { companyId, runId });
  await enqueue('company.qualify', { companyId }, { companyId, runId });
  return `${docs.length} documents, ${fetches} extra fetches`;
}

const stop = (f: Facts) => (f.certification?.value === 'certified' ? 'certified' : f.b2b_saas?.value === 'no' ? 'not_b2b' : null);
function missing(f: Facts, fact: (typeof MAP)[number]['fact']) {
  if (fact === 'certification') return !f.certification || f.certification.value === 'unknown' || !f.certification.trust_page_read && f.certification.value === 'none';
  if (fact === 'b2b_saas') return !f.b2b_saas || f.b2b_saas.value === 'unknown';
  return !stageKnown(f);
}

/** A fact counts only with a quote that is really in its document. "None" only counts from a security or trust page. */
function merge(f: Facts, r: CompanyRead, docs: Doc[], trustRead = false): Facts {
  const ok = (x: { doc: number | null; quote: string | null }) => { const d = docs.find((y) => y.id === x.doc); return d && x.quote && quoteIn(x.quote, d.text) ? d : null; };
  const out: Facts = { ...f };
  const b = r.b2b_saas, bd = ok(b);
  if (b.value !== 'unknown' && bd && (!out.b2b_saas || out.b2b_saas.value === 'unknown')) out.b2b_saas = { value: b.value, buyer: b.buyer, quote: b.quote!, url: bd.url };
  const c = r.certification, cd = ok(c);
  if ((c.value === 'certified' || c.value === 'in_progress') && cd && out.certification?.value !== 'certified') out.certification = { value: c.value, name: c.name, quote: c.quote!, url: cd.url, trust_page_read: trustRead || out.certification?.trust_page_read };
  else if (c.value === 'none' && trustRead && (!out.certification || out.certification.value === 'unknown')) out.certification = { value: 'none', trust_page_read: true };
  else if (trustRead && out.certification) out.certification = { ...out.certification, trust_page_read: true };
  const st = r.stage, sd = ok(st);
  if (sd && (st.funding_stage || st.open_roles != null || st.enterprise_tier)) out.stage = { ...out.stage, ...Object.fromEntries(Object.entries({ funding_stage: st.funding_stage, open_roles: st.open_roles, enterprise_tier: st.enterprise_tier }).filter(([, v]) => v != null)), quote: st.quote!, url: sd.url };
  const h = r.headcount, hd = ok(h);
  if (h.value && hd) out.headcount = { value: h.value, quote: h.quote!, url: hd.url };
  return out;
}

/** Fetch one page for a fact: a matching link from the homepage first, then the usual address. Greenhouse counts as the careers page. */
async function fetchFor(c: Company, paths: readonly string[], home: Page, tried: Set<string>, add: (s: string, u: string, t: string, b?: Doc['basis']) => Doc): Promise<string> {
  for (const p of paths) {
    if (p === 'greenhouse') {
      if (tried.has(p)) continue; tried.add(p);
      try {
        const tokens = home.links.map((l) => l.href.match(/greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/)?.[1]).filter((x): x is string => !!x && x !== 'embed');
        const b = isDemo() ? demoJobs(c.domain) : await greenhouse([...tokens, c.domain.split('.')[0], normName(c.name)], c.name);
        if (!b) continue;
        const use = b.jobs.filter((x) => JOB.test(x.title)).slice(0, 6);
        add('Greenhouse', b.url, `${c.name} careers\n${b.jobs.length} open roles.\n${b.jobs.map((x) => x.title).join('\n')}`);
        for (const x of use) add('Greenhouse', x.url, `${x.title}\n${x.location}\n${x.text}`.slice(0, 3500));
        await q(`insert into source_checks(company_id,source,state,detail,url) values($1,'Greenhouse','found',$2,$3) on conflict(company_id,source) do update set state='found', detail=$2, url=$3, checked_at=now()`, [c.id, `${b.jobs.length} open roles, ${use.length} relevant`, b.url]);
        return 'Greenhouse job board';
      } catch { continue; }
    }
    const link = home.links.find((l) => { try { const u = new URL(l.href); return u.hostname.endsWith(c.domain) && u.pathname.toLowerCase().startsWith(p); } catch { return false; } })?.href;
    const url = link ?? `https://${new URL(home.url).hostname}${p}`;
    if (tried.has(url)) continue; tried.add(url);
    try { const pg = isDemo() ? demoPage(url) : await getPage(url); add('Company website', pg.url, pg.text); return new URL(pg.url).pathname; } catch { /* try the next address for this fact */ }
  }
  return 'nothing found';
}

async function fundedMonthsAgo(companyId: number) {
  const r = await one<{ at: Date | null }>(`select max(published_at) at from company_sources where company_id=$1 and source in ('TechCrunch','Google News','Dealroom','Web search')`, [companyId]);
  return r?.at ? Math.floor((Date.now() - +new Date(r.at)) / (30.4 * 864e5)) : null;
}

/** What the company does, and Stage 1 for companies added by hand. */
async function describe(c: Company, home: Page): Promise<Company> {
  if (c.description && c.category && c.stage1?.category?.ok != null) return c;
  const s = await classifySite(c.name, home.text), ok = s.b2b_software === 'unclear' ? null : s.b2b_software === 'yes';
  let stage = c.stage;
  if (!stage && !isDemo() && keys.serper()) {
    const h = (await searchOrNone(`"${c.name}" ${c.domain} raises Series funding round`, 6)).find((x) => normName(x.title + x.snippet).includes(normName(c.name)) && /^Series/.test(stageInText(x.title) ?? ''));
    if (h) { stage = stageInText(h.title); await q(`insert into company_sources(company_id,source,title,url,snippet,published_at) values($1,'Web search',$2,$3,$4,$5) on conflict do nothing`, [c.id, h.title, h.link, h.snippet, h.date && !isNaN(+new Date(h.date)) ? new Date(h.date) : null]); }
  }
  const s1 = c.stage1?.outcome === 'pass' ? c.stage1 : { ...stage1(stage, ok, s.category), reason: c.stage1?.reason ?? '' };
  await q(`update companies set description=coalesce(description,$2), category=coalesce(category,$3), stage=$4, stage1=$5, stage_verified=stage_verified or $6 where id=$1`, [c.id, s.description || null, s.category, stage, j(s1), !!stage]);
  return company(c.id);
}

async function snippets(c: Company, add: (s: string, u: string, t: string, b?: Doc['basis']) => Doc, check: (s: string, st: State, d: string, u?: string) => Promise<unknown>) {
  const plan: [string, string][] = [['G2', `site:g2.com/products "${c.name}" reviews`], ['Indeed', `site:indeed.com "${c.name}" (security OR compliance) job`], ['Wellfound', `site:wellfound.com "${c.name}" (security OR compliance OR jobs)`]];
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

/** Evidence the Growth Lead adds by hand. Trusted, marked as hers, and kept through re-research. */
export async function addManualEvidence(companyId: number, e: { signal: string; claim: string; quote: string; source: string; url: string | null; strength: number }) {
  await one(`insert into evidence(company_id,signal,claim,quote,source,url,basis,strength,dedupe,why) values($1,$2,$3,$4,$5,$6,'manual',$7,$8,'Added by you') on conflict do nothing returning id`,
    [companyId, e.signal, e.claim, e.quote, e.source, e.url, e.strength, dedupeKey('manual', e.signal, e.claim, e.quote)]);
  await log('Company research', `Evidence added by hand: ${e.claim}`, { companyId, by: 'person' });
  await enqueue('company.qualify', { companyId }, { companyId });
}
