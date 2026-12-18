import Link from 'next/link';
import { q } from '@/lib/db';
import { CompanyLink, EMAIL_STATUS, Head, MiniSignals, STATUS, StatusText, When } from '@/components/ui';
import type { Status } from '@/lib/rules/status';
export default async function Companies({ searchParams }: { searchParams: Promise<{ status?: string; find?: string }> }) {
  const { status, find = '' } = await searchParams, s = status && status in STATUS ? status : null;
  const counts = await q<{ status: Status; n: number }>('select status, count(*)::int n from companies group by status');
  const rows = await q(`select c.*, p.name pname, p.title ptitle, p.email, p.email_status, (select string_agg(distinct source, ', ') from company_sources x where x.company_id=c.id) src from companies c left join contacts p on p.company_id=c.id and p.selected
    where ($1::text is null or c.status=$1) and ($2='' or c.name ilike '%'||$2||'%' or c.domain ilike '%'||$2||'%') order by c.updated_at desc limit 300`, [s, find.slice(0, 80)]);
  return <><Head title="Companies" actions={<form className="row"><input name="find" defaultValue={find} placeholder="Name or website" aria-label="Find a company" style={{ width: 200, margin: 0 }} /><button>Find</button></form>}>Every company the agents have looked at, with the evidence behind each decision.</Head>
    <div className="filters"><Link href="/companies" aria-current={!s ? 'page' : undefined}>All {counts.reduce((a, b) => a + b.n, 0)}</Link>{(Object.keys(STATUS) as Status[]).filter((k) => counts.some((c) => c.status === k)).map((k) => <Link key={k} href={`/companies?status=${k}`} aria-current={s === k ? 'page' : undefined}>{STATUS[k]} {counts.find((c) => c.status === k)!.n}</Link>)}</div>
    {rows.length ? <div className="scroll"><table className="ledger"><thead><tr><th>Company</th><th>Signals</th><th>Contact</th><th>Found in</th><th>Status</th><th>Updated</th></tr></thead><tbody>{rows.map((c) => <tr key={c.id}>
      <td><CompanyLink id={c.id} name={c.name} /><div className="small soft">{c.stage ?? 'Stage unknown'}{c.category ? `, ${c.category}` : ''}</div></td><td><MiniSignals scores={c.stage2?.scores} /></td>
      <td>{c.pname ? <>{c.pname}<div className="small soft">{c.ptitle}<br />{c.email ? `${c.email} (${EMAIL_STATUS[c.email_status] ?? c.email_status})` : 'No email found'}</div></> : <span className="soft">None</span>}</td><td className="small">{c.src}</td>
      <td><StatusText s={c.status} /><div className="small soft" style={{ maxWidth: 240 }}>{c.status_reason}</div></td><td><When d={c.updated_at} /></td></tr>)}</tbody></table></div> : <div className="empty"><p>No companies match. Start discovery from Today, or clear the filter.</p></div>}</>;
}
