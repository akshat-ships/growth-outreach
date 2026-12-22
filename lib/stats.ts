/** The numbers shown on the Live and Proof pages. Each is counted from stored records, never typed in. */
import { one, q } from './db';
import { rupees } from './ai/usage';
import type { Settings } from './settings';

export async function counters() {
  return (await one<{ sent: number; replies: number; meetings: number; seconds: number | null; timed: number }>(`
    with answered as (
      select extract(epoch from o.at - t.created_at) s from messages i
      join tasks t on t.type='reply.process' and (t.payload->>'messageId')::int = i.id
      join lateral (select at from messages o where o.company_id=i.company_id and o.direction='out' and o.approved_by='agent' and o.status='sent' and o.facts->>'turn' = i.id::text order by at limit 1) o on true
      where i.direction='in')
    select (select count(*)::int from messages where direction='out' and status='sent') sent,
      (select count(*)::int from messages where direction='in' and analysis->>'intent' is distinct from 'bounced') replies,
      (select count(*)::int from meetings where status='booked') meetings,
      (select avg(s)::float from answered) seconds, (select count(*)::int from answered) timed`))!;
}
export const took = (s: number) => (s < 90 ? `${Math.max(1, Math.round(s))} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);

export type Point = { id: number; score: number; name: string; outcome: string; at: string };
export async function disagreements() {
  const all = (await q(`select x.id, x.score, x.outcome, x.at, c.name from corrections x join companies c on c.id=x.company_id order by x.at, x.id`))
    .map((r): Point => ({ id: r.id, score: Math.round(Number(r.score)), name: r.name, outcome: r.outcome, at: new Date(r.at).toISOString() }));
  const avg = (p: Point[]) => (p.length ? Math.round(p.reduce((n, x) => n + x.score, 0) / p.length) : null), half = Math.floor(all.length / 2);
  // Early against late needs a few on each side to mean anything.
  return { all, average: avg(all), early: half >= 2 ? avg(all.slice(0, half)) : null, late: half >= 2 ? avg(all.slice(-half)) : null, half };
}

export async function costs(s: Settings) {
  const t = (await one<{ i: number; o: number; calls: number; since: Date | null }>(`select coalesce(sum(tokens_in),0)::float i, coalesce(sum(tokens_out),0)::float o, count(*)::int calls, min(at) since from ai_usage`))!;
  // Only calls whose company was found after counting began, so the figure covers the whole journey.
  const m = await one<{ name: string; i: number; o: number }>(`select c.name, (select coalesce(sum(tokens_in),0)::float from ai_usage where company_id=c.id) i, (select coalesce(sum(tokens_out),0)::float from ai_usage where company_id=c.id) o
    from meetings m join companies c on c.id=m.company_id where m.status='booked' and c.created_at >= $1 order by m.created_at desc limit 1`, [t.since ?? new Date()]);
  return { tokens: t.i + t.o, calls: t.calls, since: t.since, total: rupees(t.i, t.o, s), last: m && m.i + m.o > 0 ? { name: m.name, tokens: m.i + m.o, cost: rupees(m.i, m.o, s) } : null };
}
export const inr = (n: number) => `₹${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-IN')}`;
