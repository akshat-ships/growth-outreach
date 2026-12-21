import { keys } from '../config';
import { api } from './http';

export type HunterPerson = { name: string; title: string; email: string; status: string; score: number | null; provenance: string | null };
const h = () => ({ headers: { 'X-API-KEY': keys.hunter() }, label: 'Hunter' });
// The four rungs of the decision-maker ladder.
const TITLES = ['CISO', 'Head of Security', 'Head of Compliance', 'Head of IT', 'Director of Infrastructure', 'CTO', 'VP Engineering', 'Founder', 'CEO'];

/** People at the company who hold one of the target roles, as listed by Hunter. One credit per 10 results. */
export async function hunterPeople(domain: string): Promise<HunterPerson[]> {
  const p = new URLSearchParams({ domain, type: 'personal', required_field: 'full_name,position', job_titles: TITLES.join(','), limit: '10' });
  const r = await api(`https://api.hunter.io/v2/domain-search?${p}`, h());
  return (r.data?.emails ?? []).filter((e: any) => e.first_name && e.last_name && e.position).map((e: any) => ({
    name: `${e.first_name} ${e.last_name}`, title: e.position, email: e.value, status: e.verification?.status ?? 'unknown', score: e.confidence ?? null, provenance: e.provenance ?? null,
  }));
}
/** Email for a named person. Null when Hunter has no answer; the app never guesses one. */
export async function hunterFind(domain: string, name: string) {
  const r = await api(`https://api.hunter.io/v2/email-finder?${new URLSearchParams({ domain, full_name: name })}`, h());
  const d = r.data;
  return d?.email ? { email: String(d.email), status: String(d.verification?.status ?? 'unknown'), score: (d.score ?? null) as number | null } : null;
}
