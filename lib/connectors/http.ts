import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { parse } from 'node-html-parser';

export const UA = 'GrowthOpsResearch/1.0 (company research for B2B outreach)';

export class HttpError extends Error { constructor(public status: number, m: string, public service: string | null = null, public waitSeconds: number | null = null) { super(m); } }
/** The service never answered: a timeout, a dropped connection, or no network. */
export class NoAnswer extends Error { constructor(public service: string, m: string) { super(m); this.name = 'NoAnswer'; } }

/** JSON call to a known API. Retries only rate limits and server errors, and only when the call is safe to repeat. */
export async function api<T = any>(url: string, o: RequestInit & { label: string; safe?: boolean; timeoutMs?: number }): Promise<T> {
  const safe = o.safe ?? (!o.method || o.method === 'GET');
  for (let i = 0; ; i++) {
    let r: Response;
    try { r = await fetch(url, { ...o, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) }); }
    catch (e: any) { throw new NoAnswer(o.label, `${o.label} did not answer (${e?.cause?.code ?? e?.name ?? 'network error'}: ${String(e?.message ?? '').slice(0, 120)})`); }
    if (r.ok) return (r.status === 204 ? null : await r.json()) as T;
    const body = (await r.text()).slice(0, 300);
    if (safe && i < 2 && (r.status === 429 || r.status >= 500)) { await new Promise((s) => setTimeout(s, 1000 * 2 ** i)); continue; }
    const after = Number(r.headers.get('retry-after'));
    throw new HttpError(r.status, `${o.label} returned ${r.status}: ${body}`, o.label, after > 0 ? Math.min(after, 6 * 3600) : null);
  }
}

function privateIp(ip: string): boolean {
  if (ip.includes(':')) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:') && l.includes('.')) return privateIp(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('::ffff:') || /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(l);
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
/** Websites come from articles and user input, so never let one point the server at a private address. */
async function assertPublic(u: URL) {
  if (!/^https?:$/.test(u.protocol) || (u.port && !['80', '443'].includes(u.port))) throw new Error('Not a public web address');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((x) => x.address);
  if (!ips.length || ips.some(privateIp)) throw new Error('Not a public web address');
}

const robots = new Map<string, Promise<string[]>>();
function disallowed(origin: string): Promise<string[]> {
  if (robots.size > 500) robots.clear();
  if (!robots.has(origin)) robots.set(origin, (async () => {
    try {
      const r = await rawGet(origin + '/robots.txt', 8000);
      if (r.status !== 200) return [];
      const out: string[] = []; let mine = false, inRules = false;
      for (const line of r.text.split('\n')) {
        const m = line.replace(/#.*/, '').match(/^\s*(user-agent|disallow)\s*:\s*(.*?)\s*$/i);
        if (!m) continue;
        if (/user-agent/i.test(m[1])) { mine = (inRules ? false : mine) || m[2] === '*'; inRules = false; }
        else { inRules = true; if (mine && m[2]) out.push(m[2]); }
      }
      return out;
    } catch { return []; }
  })());
  return robots.get(origin)!;
}

async function rawGet(url: string, timeoutMs = 15_000): Promise<{ status: number; text: string; url: string }> {
  let u = new URL(url);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(u);
    const r = await fetch(u, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/xml,text/xml,*/*' }, signal: AbortSignal.timeout(timeoutMs) });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { await r.body?.cancel(); u = new URL(loc, u); continue; }
    const rd = r.body?.getReader(); const chunks: Uint8Array[] = []; let n = 0;
    while (rd) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); n += value.length; if (n > 2_000_000) { await rd.cancel(); break; } }
    return { status: r.status, text: Buffer.concat(chunks).toString('utf8'), url: u.toString() };
  }
  throw new Error('Too many redirects');
}

export type Page = { url: string; title: string; text: string; links: { href: string; text: string }[] };
export async function getPage(url: string): Promise<Page> {
  const u = new URL(url);
  const rules = await disallowed(u.origin);
  if (rules.some((r) => u.pathname.startsWith(r.replace(/\*.*$/, '')) && !/^\*|^\/\*/.test(r))) throw new Error('The site asks automated tools not to read this page');
  const r = await rawGet(url);
  if (r.status !== 200) throw new HttpError(r.status, `${u.hostname} returned ${r.status}`);
  return parsePage(r.text, r.url);
}
export async function getText(url: string) { const r = await rawGet(url); if (r.status !== 200) throw new HttpError(r.status, `${new URL(url).hostname} returned ${r.status}`); return r.text; }

export function parsePage(html: string, url: string): Page {
  const d = parse(html);
  const title = d.querySelector('title')?.text.trim() ?? '';
  const desc = d.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
  const links = d.querySelectorAll('a').flatMap((a) => {
    try { return [{ href: new URL(a.getAttribute('href') ?? '', url).toString(), text: a.text.replace(/\s+/g, ' ').trim() }]; } catch { return []; }
  });
  d.querySelectorAll('script,style,noscript,svg,template').forEach((n) => n.remove());
  const text = [title, desc, (d.querySelector('body') ?? d).structuredText].join('\n').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { url, title, text, links };
}
