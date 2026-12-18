import Link from 'next/link';
import { q } from '@/lib/db';
import { AGENTS, pending } from '@/lib/orchestrator';
import { ist, istDay } from '@/lib/rules/slots';
import { isDemo } from '@/lib/config';
import { DEMO_EXTRA } from '@/lib/demo/data';
import { researchSites, startDiscovery } from './actions';
import { Submit } from '@/components/client';
import { Review, type ReviewRow } from '@/components/review';
import { CompanyLink, EMAIL_STATUS, Head, MiniSignals, StatusText, When } from '@/components/ui';

const W = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NAMES = ['Discovery', 'Company research', 'ICP qualification', 'Contact discovery', 'Outreach', 'Reply management', 'Scheduling', 'CRM operations', 'Feedback and learning'];

export default async function Today({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const want = (await searchParams).day, day = /^\d{4}-\d{2}-\d{2}$/.test(want ?? '') && !isNaN(+new Date(want!)) ? want! : istDay();
  const [reviews, drafts, rows, running, last, days] = await Promise.all([
    q<ReviewRow>('select * from reviews where resolved_at is null order by created_at desc'),
    q(`select m.id, m.kind, c.name, c.id company_id from messages m join companies c on c.id=m.company_id where m.status='draft' order by m.at`),
    q(`select c.*, p.name pname, p.title ptitle, p.email, p.email_status from companies c left join contacts p on p.company_id=c.id and p.selected
       where (c.stage2->>'verdict'='fit' or exists(select 1 from activity a where a.company_id=c.id and a.to_status='icp_qualified')) and c.status <> 'not_a_fit' and (c.created_at at time zone 'Asia/Kolkata')::date = $1::date order by (c.stage2->>'total')::int desc, c.name`, [day]),
    q<{ type: string; n: number; names: string | null }>(`select t.type, count(*)::int n, string_agg(distinct c.name, ', ') names from tasks t left join companies c on c.id=t.company_id where t.status='running' or (t.status='queued' and t.run_after<=now()) group by t.type`),
    q<{ agent: string; text: string; at: Date }>('select distinct on (agent) agent, text, at from activity order by agent, id desc'),
    q<{ d: string }>(`select distinct to_char(created_at at time zone 'Asia/Kolkata','YYYY-MM-DD') d from companies order by 1 desc limit 7`),
  ]);
  const far = (await pending()).github;
  const d = ist(new Date(day + 'T06:00:00+05:30')), need = reviews.length + (drafts.length ? 1 : 0);
  return <>
    <Head title={`${W[d.getUTCDay()]} ${d.getUTCDate()} ${M[d.getUTCMonth()]}`} actions={<form action={startDiscovery}><Submit className="go">Start discovery</Submit></form>}>
      {far ? 'GitHub Actions is reading sources, or about to start. This page updates by itself.' : running.length ? 'Agents are working. This page updates by itself.' : need ? `${need} ${need === 1 ? 'thing needs' : 'things need'} you.` : 'Nothing needs you right now.'}
    </Head>
    <section>
      <h2>ICP-fit companies added {day === istDay() ? 'today' : 'that day'}</h2>
      {days.length > 1 && <div className="filters">{days.map((x) => <Link key={x.d} href={`/?day=${x.d}`} aria-current={x.d === day ? 'page' : undefined}>{x.d}</Link>)}</div>}
      {rows.length ? <div className="scroll"><table className="ledger"><thead><tr><th>Company</th><th>Why it fits</th><th>Signals</th><th>Contact</th><th>Status</th></tr></thead><tbody>
        {rows.map((c) => <tr key={c.id}>
          <td><CompanyLink id={c.id} name={c.name} /><div className="small soft">{c.stage ?? 'Stage unknown'}<br />{c.domain}</div></td>
          <td className="why">{c.stage2.summary}</td><td><MiniSignals scores={c.stage2.scores} /></td>
          <td>{c.pname ? <>{c.pname}<div className="small soft">{c.ptitle}</div>{c.email ? <div className="small">{c.email}<br /><span className="soft">{EMAIL_STATUS[c.email_status] ?? c.email_status}</span></div> : <div className="small red">No email found</div>}</> : <span className="soft">None yet</span>}</td>
          <td><StatusText s={c.status} /></td></tr>)}</tbody></table></div>
        : <div className="empty"><p>{running.length ? 'Companies appear here as soon as they pass both rubrics.' : 'No companies yet. Start discovery to search the news, or paste websites below to research companies you already have in mind.'}</p></div>}
    </section>
    <div className="cols">
      <section><h2>Needs you</h2>
        {drafts.length > 0 && <div className="item you"><h3>{drafts.length} {drafts.length === 1 ? 'email' : 'emails'} waiting for approval</h3><p>{drafts.map((x) => x.name).join(', ')}. Nothing goes out until you approve it.</p><Link className="btn" href="/drafts">Review drafts</Link></div>}
        {reviews.map((r) => <Review key={r.id} r={r} />)}
        {!need && <p className="soft">All clear.</p>}
      </section>
      <div>
        <section><h2>Research websites</h2><form action={researchSites}><label>Company websites<small>One per line, up to 25{isDemo() ? `. In demo mode try ${DEMO_EXTRA[0]}` : ''}</small><textarea name="sites" rows={3} required /></label><Submit>Research these</Submit></form></section>
        <section><h2>Agents</h2><ul className="plain agents">{NAMES.map((n) => {
          const on = running.filter((r) => AGENTS[r.type]?.agent === n), l = last.find((a) => a.agent === n);
          return <li key={n}><span className={`dot ${on.length ? 'on' : l?.text.startsWith('Stopped') ? 'bad' : ''}`} /><div><h3>{n}</h3><div className="small soft">{on.length ? on.map((r) => `${AGENTS[r.type].doing}${r.names ? `: ${r.names}` : ''}`).join('. ') : l ? <>{l.text} <When d={l.at} /></> : 'Nothing to do yet'}</div></div></li>;
        })}</ul><p className="small soft" style={{ marginTop: 12 }}>The tenth, Database and memory, records every change the others make.</p></section>
      </div>
    </div>
  </>;
}
