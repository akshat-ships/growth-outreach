/** Agent 1, Discovery. Collect, apply Stage 1, remove duplicates, shortlist. */
import { isDemo, keys } from '../config';
import { j, one, q, tx } from '../db';
import { settings } from '../settings';
import { classifySite, extractNews } from '../ai';
import { dealroom, googleNews, newsSearch, searchOrNone, techCrunch, type Item } from '../connectors/sources';
import { getPage } from '../connectors/http';
import { demoDomain, demoItems, demoName, demoPage } from '../demo/data';
import { normName, toDomain } from '../rules/domain';
import { stage1, stageInText, type Stage1 } from '../rules/stage1';
import { dedupeKey, enqueue, log } from './memory';

type Found = { name: string; stage: string | null; b2b: boolean | null; category: string | null; description: string | null; items: Item[] };

export async function discover(runId: number): Promise<string> {
  const run = await one<{ stats: any }>('select stats from runs where id=$1', [runId]);
  if (run?.stats.websites) return addWebsites(runId, run.stats.websites);

  // Newest news first. If that doesn't fill the shortlist with companies we don't have yet, go back a week at a time.
  const began = Date.now(), room = process.env.GITHUB_ACTIONS ? 300_000 : 100_000;
  const limit = (await settings()).shortlistSize, sources: Sources = {};
  const counts = { found: 0, shortlisted: 0, rejected: 0, hold: 0, known: 0, over_limit: 0 }, seen = new Set<string>(), names = new Set<string>();
  const have = new Set((await q<{ name: string }>('select name from companies where run_id is distinct from $1', [runId])).map((c) => normName(c.name)));
  await q('delete from candidates where run_id=$1', [runId]); // a retried run starts its list again
  counts.shortlisted = (await one<{ n: number }>('select count(*)::int n from companies where run_id=$1', [runId]))!.n;
  let articles = 0, unread = 0, weeks = 0;

  for (let week = 0; week < (isDemo() ? 1 : MAX_WEEKS); week++) {
    if (week && (counts.shortlisted >= limit || Date.now() - began > room)) break;
    weeks++;
    const all = await collect(week, sources), items = await notRead(all);
    articles += all.length; unread += items.length;
    const hits = items.length ? await extractNews(items) : [];
    // Merge the same company across articles before judging it.
    const found = new Map<string, Found>();
    for (const h of hits) {
      const it = items[h.index];
      if (!it || !normName(h.company) || !`${it.title} ${it.text}`.toLowerCase().includes(h.company.toLowerCase())) continue; // name must be in the article
      const k = normName(h.company), f = found.get(k) ?? { name: h.company, stage: null, b2b: null, category: null, description: null, items: [] };
      f.stage ??= stageInText(`${it.title} ${it.text}`);
      if (h.b2b_software !== 'unclear') f.b2b ??= h.b2b_software === 'yes';
      f.category ??= h.category;
      if (!f.items.some((x) => x.url === it.url)) f.items.push(it);
      found.set(k, f);
    }
    const ranked = [...found.values()].filter((f) => !names.has(normName(f.name))).sort((a, b) => b.items.length - a.items.length || latest(b) - latest(a));
    const later = new Set<Item>(); // left for the next run, so not marked as read
    for (const f of ranked) {
      names.add(normName(f.name)); counts.found++;
      let s1 = stage1(f.stage, f.b2b, f.category), domain: string | null = null;
      let outcome: keyof typeof counts = s1.outcome === 'reject' ? 'rejected' : s1.outcome === 'pass' ? 'shortlisted' : 'hold', reason = s1.reason;
      if (s1.stage.ok && s1.outcome !== 'reject') {
        if (have.has(normName(f.name))) { outcome = 'known'; reason = 'Already in your database'; }
        else if (counts.shortlisted >= limit) { outcome = 'over_limit'; reason = `Today's shortlist of ${limit} was already full. The next run picks it up`; }
        else if (Date.now() - began > room + 60_000) { outcome = 'over_limit'; reason = 'This run ran out of time. The next run picks it up'; }
        else {
          const site = await resolveSite(f);
          domain = site?.domain ?? null;
          if (!domain) { outcome = 'hold'; reason = keys.serper() || isDemo() ? 'Official website could not be confirmed' : 'Official website could not be looked up without a Serper key'; }
          else {
            if (f.b2b === null && site!.text) { // the article didn't say what they sell, so their own site decides
              const c = await classifySite(f.name, site!.text);
              f.b2b = c.b2b_software === 'unclear' ? null : c.b2b_software === 'yes';
              f.category ??= c.category; f.description ??= c.description;
              s1 = stage1(f.stage, f.b2b, f.category); reason = s1.reason;
              outcome = s1.outcome === 'reject' ? 'rejected' : s1.outcome === 'pass' ? 'shortlisted' : 'hold';
            }
            const known = await one<{ run_id: number }>('select run_id from companies where domain=$1', [domain]);
            if (seen.has(domain) || (known && known.run_id !== runId)) { outcome = 'known'; reason = 'Already in your database'; }
          }
        }
      }
      if (outcome === 'shortlisted') { if (await addCompany(runId, f, domain!, s1)) counts.shortlisted++; }
      else counts[outcome as 'hold']++;
      if (outcome === 'over_limit') f.items.forEach((i) => later.add(i));
      if (domain) seen.add(domain);
      await q('insert into candidates(run_id,name,domain,stage,category,outcome,reason,sources) values($1,$2,$3,$4,$5,$6,$7,$8)',
        [runId, f.name, domain, f.stage, f.category, outcome, reason, j(f.items.map((i) => ({ source: i.source, title: i.title, url: i.url })))]);
    }
    if (!isDemo()) for (const i of items) if (!later.has(i)) await q('insert into articles_read(key) values($1) on conflict do nothing', [keyOf(i)]);
    // Saved after each week, so the page shows progress while it works.
    await q('update runs set stats=$2 where id=$1', [runId, j({ ...counts, articles, unread, weeks, sources })]);
  }
  const text = `Read ${unread} new articles from the last ${weeks === 1 ? 'week' : `${weeks} weeks`}, found ${counts.found} companies, shortlisted ${counts.shortlisted}`;
  await log('Discovery', text, { runId });
  return text;
}
const MAX_WEEKS = 8;
const keyOf = (i: Item) => dedupeKey(i.title.replace(/\s[-|]\s[^-|]{2,40}$/, '').replace(/\W+/g, ' ').trim()); // the same story under another publisher's name counts once
async function notRead(items: Item[]): Promise<Item[]> {
  if (isDemo()) return items;
  const once = [...new Map(items.map((i) => [keyOf(i), i])).values()];
  const read = new Set((await q<{ key: string }>('select key from articles_read where key = any($1)', [once.map(keyOf)])).map((r) => r.key));
  return once.filter((i) => !read.has(keyOf(i)));
}
type Sources = Record<string, { count: number; note?: string }>;
const latest = (f: Found) => Math.max(0, ...f.items.map((i) => (i.published ? +new Date(i.published) : 0)));

async function collect(week: number, sources: Sources): Promise<Item[]> {
  if (isDemo()) {
    const items = demoItems();
    for (const i of items) (sources[i.source] ??= { count: 0 }).count++;
    return items;
  }
  const items: Item[] = [], serper = !!keys.serper();
  const jobs: [Item['source'], ((week: number) => Promise<Item[]>) | null][] = [['TechCrunch', techCrunch], ['News search', serper ? newsSearch : null], ['Dealroom', serper ? dealroom : null]];
  if (!week) jobs.push(['Google News', googleNews]); // its feed only covers the last week
  let failed = 0;
  await Promise.all(jobs.map(async ([name, fn]) => {
    const s = (sources[name] ??= { count: 0 });
    if (!fn) { s.note = 'Needs a web search key'; failed++; return; }
    try { const r = await fn(week); s.count += r.length; items.push(...r); } catch (e: any) { failed++; if (!week) s.note = String(e.message).slice(0, 160); }
  }));
  if (!week && failed === jobs.length) throw new Error(`No source could be read. ${Object.entries(sources).map(([k, v]) => `${k}: ${v.note}`).join('; ')}`);
  return items;
}

/** Find the official site: first a link in the article, then search. Either way the page must name the company. */
async function resolveSite(f: Found): Promise<{ domain: string; text: string } | null> {
  if (isDemo()) { const d = demoDomain(f.name); return d ? { domain: d, text: safe(() => demoPage(`https://${d}`).text) } : null; }
  const n = normName(f.name), tries: string[] = [];
  const tc = f.items.find((i) => i.source === 'TechCrunch' || i.source === 'News search');
  if (tc) try { tries.push(...(await getPage(tc.url)).links.filter((l) => normName(l.text) === n && new URL(l.href).hostname !== new URL(tc.url).hostname && !/techcrunch|linkedin|crunchbase|twitter|x\.com/.test(l.href)).map((l) => l.href)); } catch { /* fall through to search */ }
  if (keys.serper()) tries.push(...(await searchOrNone(`${f.name} official website ${f.category ?? 'software'}`, 6)).map((h) => h.link).filter((l) => normName(toDomain(l)?.split('.')[0] ?? '').includes(n)));
  for (const t of [...new Set(tries.map(toDomain))].slice(0, 3)) {
    if (!t) continue;
    try { const p = await getPage(`https://${t}`); if (normName(p.text.slice(0, 5000)).includes(n)) return { domain: toDomain(p.url) ?? t, text: p.text }; } catch { /* try the next one */ }
  }
  return null;
}
const safe = (fn: () => string) => { try { return fn(); } catch { return ''; } };

async function addCompany(runId: number, f: Found, domain: string, s1: Stage1) {
  return tx(async () => {
    const c = await one<{ id: number }>(`insert into companies(name,domain,website,description,category,stage,stage_verified,stage1,run_id) values($1,$2,$3,$4,$5,$6,true,$7,$8)
      on conflict(domain) do nothing returning id`, [f.name, domain, `https://${domain}`, f.description, f.category, f.stage, j(s1), runId]);
    if (!c) return false;
    for (const i of f.items) await q(`insert into company_sources(company_id,source,title,url,snippet,published_at) values($1,$2,$3,$4,$5,$6) on conflict do nothing`, [c.id, i.source, i.title, i.url, i.text, i.published]);
    await log('Discovery', `Shortlisted from ${[...new Set(f.items.map((i) => i.source))].join(' and ')}`, { companyId: c.id, runId, to: 'discovered' });
    await enqueue('company.research', { companyId: c.id }, { companyId: c.id, runId });
    return true;
  });
}

async function addWebsites(runId: number, sites: string[]): Promise<string> {
  const n = { found: sites.length, shortlisted: 0, rejected: 0, hold: 0, known: 0 };
  await q('delete from candidates where run_id=$1', [runId]);
  for (const d of [...new Set(sites)]) {
    const old = await one<{ name: string; run_id: number }>('select name, run_id from companies where domain=$1', [d]);
    const name = old?.name ?? (isDemo() && demoName(d)) ?? d.split('.')[0].replace(/^./, (c) => c.toUpperCase());
    const mine = old?.run_id === runId;
    if (!old) {
      await tx(async () => {
        const s1 = { ...stage1(null, null, null), reason: 'You added this company, so Stage 1 was not used to filter it' };
        const c = await one<{ id: number }>(`insert into companies(name,domain,website,stage1,run_id) values($1,$2,$3,$4,$5) returning id`, [name || d, d, `https://${d}`, j(s1), runId]);
        await q(`insert into company_sources(company_id,source,title,url) values($1,'Your list','Added by you',$2)`, [c!.id, `https://${d}`]);
        await log('Discovery', 'Added from your list of websites', { companyId: c!.id, runId, by: 'person', to: 'discovered' });
        await enqueue('company.research', { companyId: c!.id }, { companyId: c!.id, runId });
      });
    }
    if (old && !mine) n.known++; else n.shortlisted++;
    await q('insert into candidates(run_id,name,domain,outcome,reason,sources) values($1,$2,$3,$4,$5,$6)', [runId, name || d, d, old && !mine ? 'known' : 'shortlisted', old && !mine ? 'Already in your database' : 'Added by you', j([])]);
  }
  await q('update runs set stats = stats || $2 where id=$1', [runId, j(n)]);
  return `Added ${n.shortlisted}, ${n.known} already known`;
}
