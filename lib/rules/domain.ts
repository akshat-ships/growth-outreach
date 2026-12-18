const MULTI = new Set(['co.uk', 'co.in', 'com.au', 'co.nz', 'com.br', 'co.jp', 'com.sg', 'org.uk', 'co.za', 'com.mx']);

/** Registrable domain for a URL or bare host, or null if it isn't a public web address. */
export function toDomain(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let host: string;
  try { host = new URL(s).hostname.toLowerCase().replace(/\.$/, ''); } catch { return null; }
  if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(host)) return null;
  const p = host.split('.');
  if (['localhost', 'local', 'internal', 'lan'].includes(p.at(-1)!)) return null;
  return p.slice(MULTI.has(p.slice(-2).join('.')) ? -3 : -2).join('.');
}

export const normName = (n: string) =>
  n.toLowerCase().normalize('NFKD').replace(/\b(inc|llc|ltd|limited|corp|gmbh|pvt|technologies|labs)\b\.?/g, '').replace(/[^a-z0-9]/g, '');

export const norm = (t: string) =>
  t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim();

/** True when the quote really appears in the source text. This is what keeps evidence honest. */
export const quoteIn = (quote: string, text: string) => norm(quote).length >= 8 && norm(text).includes(norm(quote));
