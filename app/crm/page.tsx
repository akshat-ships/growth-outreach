import Link from 'next/link';
import { q } from '@/lib/db';
import { isDemo } from '@/lib/config';
import { CompanyLink, Head, PIPELINE, STATUS, When } from '@/components/ui';
export default async function Crm() {
  const counts = Object.fromEntries((await q('select status, count(*)::int n from companies group by status')).map((r) => [r.status, r.n]));
  const log = await q('select l.*, c.name from crm_log l join companies c on c.id=l.company_id order by l.at desc, l.id desc limit 200');
  const other = (Object.keys(STATUS) as (keyof typeof STATUS)[]).filter((s) => !PIPELINE.includes(s)), N = ({ s }: { s: keyof typeof STATUS }) => <tr><td><Link href={`/companies?status=${s}`}>{STATUS[s]}</Link></td><td className="num"><strong>{counts[s] ?? 0}</strong></td></tr>;
  return <><Head title="CRM">{isDemo() ? 'In demo mode these updates are recorded here only.' : 'Each update is copied to HubSpot once, after the thing it describes has happened.'}</Head>
    <div className="cols"><section><h2>Updates</h2>{log.length ? <div className="scroll"><table className="ledger"><thead><tr><th>Company</th><th>Update</th><th>Result</th><th>When</th></tr></thead><tbody>{log.map((l) => <tr key={l.id}><td><CompanyLink id={l.company_id} name={l.name} /></td><td>{l.summary}</td><td className={l.state === 'failed' ? 'red small' : 'small'}>{l.state === 'synced' ? 'In HubSpot' : l.state === 'simulated' ? 'Simulated' : `Failed: ${l.error}`}</td><td><When d={l.at} /></td></tr>)}</tbody></table></div> : <div className="empty"><p>No updates yet. They appear as companies move through the pipeline.</p></div>}</section>
      <section><h2>Pipeline</h2><table className="ledger"><tbody>{PIPELINE.map((s) => <N key={s} s={s} />)}</tbody></table><h2 style={{ marginTop: 28 }}>Outside the pipeline</h2><table className="ledger"><tbody>{other.map((s) => <N key={s} s={s} />)}</tbody></table></section></div></>;
}
