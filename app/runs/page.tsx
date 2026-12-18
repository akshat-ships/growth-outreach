import Link from 'next/link';
import { q } from '@/lib/db';
import { startDiscovery } from '../actions';
import { Submit } from '@/components/client';
import { Head, Out, When } from '@/components/ui';
const OUT: Record<string, [string, string]> = { shortlisted: ['Shortlisted', 'good'], rejected: ['Rejected', 'off'], hold: ['Held, not enough known', 'you'], known: ['Already known', 'off'], over_limit: ['Over the daily limit', 'off'] };
const TRIG: Record<string, string> = { schedule: 'Scheduled', manual: 'Started by you', websites: 'Your websites' };
export default async function Runs({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const runs = await q('select * from runs order by id desc limit 30'), want = (await searchParams).run ?? String(runs[0]?.id), pick = runs.find((r) => String(r.id) === want);
  const cs = pick ? await q(`select k.*, c.id cid from candidates k left join companies c on c.domain=k.domain where k.run_id=$1 order by array_position(array['shortlisted','hold','rejected','known','over_limit'], k.outcome), k.id`, [pick.id]) : [];
  return <><Head title="Discovery" actions={<form action={startDiscovery}><Submit className="go">Start discovery</Submit></form>}>Runs every weekday at 8:00 AM IST in live mode, on GitHub Actions. Everything found is listed, including what was turned down and why.</Head>
    {!pick ? <div className="empty"><p>No runs yet.</p></div> : <><div className="filters">{runs.map((r) => <Link key={r.id} href={`/runs?run=${r.id}`} aria-current={r.id === pick.id ? 'page' : undefined}>{TRIG[r.trigger]}, <When d={r.created_at} /></Link>)}</div>
      {pick.stats.sources && <p>{Object.entries(pick.stats.sources as Record<string, { count: number; note?: string }>).map(([k, v]) => <span key={k} style={{ marginRight: 22 }}>{k}: {v.note ? <span className="red">{v.note}</span> : `${v.count} articles`}</span>)}</p>}
      <div className="scroll"><table className="ledger"><thead><tr><th>Company</th><th>Stage</th><th>Category</th><th>Result</th><th>Why</th><th>Seen in</th></tr></thead><tbody>{cs.map((c) => <tr key={c.id}><td><strong>{c.cid ? <Link href={`/companies/${c.cid}`}>{c.name}</Link> : c.name}</strong><div className="small soft">{c.domain}</div></td><td>{c.stage ?? <span className="soft">Not stated</span>}</td><td>{c.category ?? <span className="soft">Not stated</span>}</td><td><span className={`status ${OUT[c.outcome][1]}`}>{OUT[c.outcome][0]}</span></td><td className="small" style={{ maxWidth: 260 }}>{c.reason}</td><td className="small">{c.sources.map((s: any) => <div key={s.url}><Out href={s.url}>{s.source}</Out></div>)}</td></tr>)}</tbody></table></div></>}</>;
}
