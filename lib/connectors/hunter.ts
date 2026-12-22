import { keys } from '../config';
import { api, HttpError } from './http';

export type HunterPerson = { name: string; title: string; email: string; status: string; score: number | null; provenance: string | null };
const h = () => ({ headers: { 'X-API-KEY': keys.hunter() }, label: 'Hunter' });
/** Hunter answers 403, not 429, when calls come too close together, so wait and ask again. */
async function ask(url: string) {
  for (let i = 0; ; i++) try { return await api(url, h()); } catch (e) { if (!(e instanceof HttpError && e.status === 403 && i < 2)) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
}
// The four rungs of the decision-maker ladder.
const TITLES = ['CISO', 'Head of Security', 'Head of Compliance', 'Head of IT', 'Director of Infrastructure', 'CTO', 'VP Engineering', 'Founder', 'CEO'];

/** People at the company, as listed by Hunter: first those with a target title, or, when wide, anyone senior. A search with no result costs nothing. */
export async function hunterPeople(domain: string, wide = false): Promise<HunterPerson[]> {
  const p = new URLSearchParams({ domain, type: 'personal', required_field: 'full_name,position', limit: '10', ...(wide ? { seniority: 'executive,senior' } : { job_titles: TITLES.join(',') }) });
  const r = await ask(`https://api.hunter.io/v2/domain-search?${p}`);
  return (r.data?.emails ?? []).filter((e: any) => e.first_name && e.last_name && e.position).map((e: any) => ({
    name: `${e.first_name} ${e.last_name}`, title: e.position, email: e.value, status: e.verification?.status ?? 'unknown', score: e.confidence ?? null, provenance: e.provenance ?? null,
  }));
}
/** Email for a named person. Null when Hunter has no answer; the app never guesses one. */
export async function hunterFind(domain: string, name: string) {
  const r = await ask(`https://api.hunter.io/v2/email-finder?${new URLSearchParams({ domain, full_name: name })}`);
  const d = r.data;
  return d?.email ? { email: String(d.email), status: String(d.verification?.status ?? 'unknown'), score: (d.score ?? null) as number | null } : null;
}
