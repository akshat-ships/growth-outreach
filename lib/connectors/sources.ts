/** Discovery and research sources. */
import { XMLParser } from 'fast-xml-parser';
import { keys } from '../config';
import { api, getText, HttpError } from './http';
import { recordError, serviceWorked } from '../errors';
import { normName } from '../rules/domain';

export type Item = { source: 'TechCrunch' | 'Dealroom' | 'Google News' | 'News search'; title: string; url: string; text: string; published: string | null };

const xml = new XMLParser({ ignoreAttributes: true, processEntities: true, htmlEntities: true });
const plain = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const RAISE = /\brais(es|ed|ing)\b|\bseries [a-c]\b|\bfunding\b|\bsecures\b|\bround\b/i;

export function parseRss(body: string, source: Item['source']): Item[] {
  const items = xml.parse(body)?.rss?.channel?.item ?? [];
  return (Array.isArray(items) ? items : [items]).map((i: any) => {
    const d = new Date(i.pubDate);
    return { source, title: plain(i.title), url: plain(i.link), text: plain(i.description).slice(0, 800), published: isNaN(+d) ? null : d.toISOString() };
  }).filter((i: Item) => i.title && /^https?:/.test(i.url));
}

/** Page 0 is the latest posts; higher pages go further back. */
export async function techCrunch(page = 0): Promise<Item[]> {
  const feeds = ['https://techcrunch.com/category/venture/feed/', 'https://techcrunch.com/category/startups/feed/'].map((f) => f + (page ? `?paged=${page + 1}` : ''));
  const got = await Promise.allSettled(feeds.map(async (f) => parseRss(await getText(f), 'TechCrunch')));
  if (got.every((g) => g.status === 'rejected')) throw (got[0] as PromiseRejectedResult).reason;
  return got.flatMap((g) => (g.status === 'fulfilled' ? g.value : [])).filter((i) => RAISE.test(i.title + i.text));
}
export async function googleNews(): Promise<Item[]> {
  const qs = ['"Series A" software startup raises when:7d', '"Series B" SaaS raises when:7d', '"Series C" software raises when:7d'];
  const got = await Promise.allSettled(qs.map(async (s) =>
    parseRss(await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(s)}&hl=en-US&gl=US&ceid=US:en`), 'Google News').slice(0, 25)));
  if (got.every((g) => g.status === 'rejected')) throw (got[0] as PromiseRejectedResult).reason;
  return got.flatMap((g) => (g.status === 'fulfilled' ? g.value : [])).filter((i) => RAISE.test(i.title));
}

export type Hit = { title: string; link: string; snippet: string; date?: string };
/**
 * One call to Serper. Its free plan refuses more than 10 results, and some searches with quotes, OR or site:,
 * so those are asked again in plain words. A refused search costs nothing.
 */
let plainOnly = false;
export const plainQuery = (q: string) => q.replace(/-site:\S+/g, ' ').replace(/site:/g, ' ').replace(/["()]/g, ' ').replace(/\bOR\b/g, ' ').replace(/\s+/g, ' ').trim();
async function serper(path: 'search' | 'news', query: string, more: Record<string, unknown> = {}): Promise<any> {
  const go = (q: string) => api(`https://google.serper.dev/${path}`, { label: 'Serper', method: 'POST', safe: true, headers: { 'X-API-KEY': keys.serper(), 'content-type': 'application/json' }, body: JSON.stringify({ ...more, q }) });
  const plain = plainQuery(query);
  if (plainOnly) return go(plain);
  try { return await go(query); } catch (e) {
    if (!(e instanceof HttpError && e.status === 400 && /not allowed/i.test(e.message)) || plain === query) throw e;
    const out = await go(plain); plainOnly = true; return out;
  }
}
export async function search(query: string, num = 8, page = 1): Promise<Hit[]> {
  const r = await serper('search', query, { num: Math.min(num, 10), ...(page > 1 ? { page } : {}) });
  // Asked in plain words, "site:" no longer holds, so it is applied here.
  const [host, path = ''] = (query.match(/(?:^|\s)site:(\S+)/)?.[1] ?? '').split(/\/(.*)/), hits: any[] = r.organic ?? [];
  return hits.map((h) => ({ title: String(h.title ?? ''), link: String(h.link ?? ''), snippet: String(h.snippet ?? ''), date: h.date }))
    .filter((h) => { if (!host) return true; try { const u = new URL(h.link); return (u.hostname === host || u.hostname.endsWith(`.${host}`)) && u.pathname.startsWith(`/${path}`); } catch { return false; } });
}
/** Search that never stops a step: a refused key or an outage just means no extra results this time. */
export async function searchOrNone(query: string, num = 8): Promise<Hit[]> {
  if (!keys.serper()) return [];
  try { const r = await search(query, num); await serviceWorked('Serper'); return r; }
  catch (e: any) { console.warn(`Web search skipped: ${String(e?.message ?? e).slice(0, 160)}`); await recordError(e, { step: 'web.search', doing: 'Web search', outcome: 'skipped' }); return []; }
}
const NEWS = ['"Series A" B2B SaaS startup raises', '"Series B" software company raises', '"Series C" software company raises', '"Series A" AI platform for enterprises raises', '"Series B" fintech OR healthtech software raises', '"Series A" SaaS startup India raises', '"Series A" developer tools OR infrastructure startup raises', '"Series B" HR OR legal OR finance software raises'];
/** Funding news for one week, through the search API. Week 0 is the last 7 days, week 1 the 7 before that. */
export async function newsSearch(week = 0): Promise<Item[]> {
  const day = (ago: number) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`; };
  const got = await Promise.allSettled(NEWS.map((q) => serper('news', q, { num: 10, tbs: `cdr:1,cd_min:${day(week * 7 + 7)},cd_max:${day(week * 7)}` })));
  if (got.every((g) => g.status === 'rejected')) throw (got[0] as PromiseRejectedResult).reason;
  return got.flatMap((g) => (g.status === 'fulfilled' ? g.value.news ?? [] : [])).map((h: any): Item => ({ source: 'News search', title: String(h.title ?? ''), url: String(h.link ?? ''), text: String(h.snippet ?? ''), published: null }))
    .filter((i) => /^https?:/.test(i.url) && RAISE.test(i.title + i.text));
}
export async function dealroom(page = 0): Promise<Item[]> {
  const hits = await search('site:dealroom.co "Series A" OR "Series B" OR "Series C" B2B SaaS company funding', 10, page + 1);
  return hits.map((h) => ({ source: 'Dealroom', title: h.title, url: h.link, text: h.snippet, published: null }));
}

export type Job = { title: string; url: string; location: string; text: string; updated: string | null };
/** Greenhouse's public job board API. The board name must match the company, since slugs are guessable. */
export async function greenhouse(tokens: string[], companyName: string): Promise<{ url: string; jobs: Job[] } | null> {
  for (const t of [...new Set(tokens)].slice(0, 4)) {
    try {
      const b = await api(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}`, { label: 'Greenhouse' });
      const a = normName(b.name ?? ''), c = normName(companyName);
      if (!a || !(a.includes(c) || c.includes(a))) continue;
      const r = await api(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs?content=true`, { label: 'Greenhouse' });
      return {
        url: `https://boards.greenhouse.io/${t}`,
        jobs: (r.jobs ?? []).map((x: any) => ({
          title: String(x.title), url: String(x.absolute_url), location: x.location?.name ?? '', updated: x.updated_at ?? null,
          text: plain(String(x.content ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')),
        })),
      };
    } catch (e) { if (!(e instanceof HttpError && e.status === 404)) throw e; }
  }
  return null;
}
