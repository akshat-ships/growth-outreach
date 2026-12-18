import { one, q } from '@/lib/db';
import { AGENTS } from '@/lib/orchestrator';
import { Head } from '@/components/ui';
export default async function Performance() {
  const f = (await one(`select count(*)::int found, count(*) filter (where stage2->>'verdict'='fit' or exists(select 1 from activity a where a.company_id=c.id and a.to_status='icp_qualified'))::int fit,
    count(*) filter (where exists(select 1 from contacts p where p.company_id=c.id and p.selected and p.email is not null))::int contact,
    count(*) filter (where exists(select 1 from messages m where m.company_id=c.id and m.kind='intro' and m.status='sent'))::int sent,
    count(*) filter (where exists(select 1 from messages m where m.company_id=c.id and m.direction='in' and coalesce(m.analysis->>'intent','') not in ('out_of_office','bounced')))::int replied,
    count(*) filter (where exists(select 1 from activity a where a.company_id=c.id and a.to_status='interested'))::int interested,
    count(*) filter (where exists(select 1 from meetings m where m.company_id=c.id and m.status='booked'))::int booked from companies c`))!;
  const e = await q<{ changed: number; name: string }>('select e.changed, c.name from edits e join companies c on c.id=e.company_id order by e.id'), t = await q(`select type, count(*)::int n, count(*) filter (where status in ('failed','blocked'))::int bad, round(avg(extract(epoch from finished_at-locked_at))::numeric,1)::float secs from tasks where finished_at is not null group by type order by type`);
  const src = await q(`select s.source, count(distinct c.id)::int n, count(distinct c.id) filter (where c.stage2->>'verdict'='fit')::int fit from company_sources s join companies c on c.id=s.company_id group by 1 order by 3 desc, 2 desc`);
  const steps: [string, number][] = [['Shortlisted', f.found], ['ICP fit', f.fit], ['Contact with email', f.contact], ['Intro sent', f.sent], ['Replied', f.replied], ['Interested', f.interested], ['Call booked', f.booked]];
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'No data yet'), avg = (x: { changed: number }[]) => Math.round((x.reduce((s, r) => s + r.changed, 0) / x.length) * 100), half = Math.ceil(e.length / 2);
  return <><Head title="Performance">Counted from what actually happened, across all companies.</Head>
    <div className="cols"><div><section><h2>From shortlist to call</h2><div className="funnel">{steps.map(([l, n]) => [<span key={l}>{l}</span>, <strong key={l + 'n'} className="num">{n}</strong>, <i key={l + 'b'} style={{ width: `${f.found ? (n / f.found) * 100 : 0}%` }} />])}</div></section>
      <section><h2>How much you edit</h2>{e.length >= 4 ? <p>You changed {avg(e.slice(0, half))}% of words in your first {half} emails and {avg(e.slice(half))}% in the {e.length - half} since. A falling number means the drafts are getting closer to your style.</p> : <p className="soft">After four approved emails this compares your earlier edits with your recent ones. So far: {e.length}.</p>}</section>
      <section><h2>Agent work</h2><div className="scroll"><table className="ledger"><thead><tr><th>Task</th><th>Done</th><th>Stopped</th><th>Average seconds</th></tr></thead><tbody>{t.map((x) => <tr key={x.type}><td>{AGENTS[x.type]?.doing ?? x.type}</td><td className="num">{x.n - x.bad}</td><td className={`num ${x.bad ? 'red' : ''}`}>{x.bad}</td><td className="num">{x.secs}</td></tr>)}</tbody></table></div></section></div>
      <div><section><h2>Rates</h2><table className="ledger"><tbody>{([['Shortlist that fits', pct(f.fit, f.found)], ['Reply rate', pct(f.replied, f.sent)], ['Interested, of replies', pct(f.interested, f.replied)], ['Calls, of intros sent', pct(f.booked, f.sent)]] as const).map(([a, b]) => <tr key={a}><td>{a}</td><td className="num"><strong>{b}</strong></td></tr>)}</tbody></table></section>
        <section><h2>Which sources find fits</h2><table className="ledger"><thead><tr><th>Source</th><th>Companies</th><th>Fits</th></tr></thead><tbody>{src.map((s) => <tr key={s.source}><td>{s.source}</td><td className="num">{s.n}</td><td className="num">{s.fit}</td></tr>)}</tbody></table></section></div></div></>;
}
