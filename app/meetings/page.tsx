import { q } from '@/lib/db';
import { settings } from '@/lib/settings';
import { fmtSlot } from '@/lib/rules/slots';
import { CompanyLink, Head, Out, StatusText } from '@/components/ui';
export default async function Meetings() {
  const rows = await q(`select m.*, c.name, c.status cstatus, p.name pname, p.title ptitle, p.email, p.email_status from meetings m join companies c on c.id=m.company_id left join contacts p on p.id=m.contact_id where m.status <> 'cancelled' order by m.start_at nulls last, m.id`);
  const booked = rows.filter((m) => m.start_at), open = rows.filter((m) => !m.start_at), s = await settings();
  return <><Head title="Meetings">Calls are 30 minutes, on weekdays from 10:00 AM to 6:00 PM IST, with at least {s.gapMinutes} minutes between them.</Head>
    <section><h2>Booked</h2>{booked.length ? <div className="scroll"><table className="ledger"><thead><tr><th>When</th><th>Company</th><th>Attendee</th><th>Invitation</th></tr></thead><tbody>{booked.map((m) => <tr key={m.id}><td className="num"><strong>{fmtSlot(m.start_at)}</strong></td><td><CompanyLink id={m.company_id} name={m.name} /></td><td>{m.pname}<div className="small soft">{m.ptitle}<br />{m.email}</div></td><td>{m.status === 'agreed' ? 'Agreed, being booked' : m.simulated ? 'Simulated' : <Out href={m.event_link}>Sent, open in Google Calendar</Out>}</td></tr>)}</tbody></table></div> : <div className="empty"><p>No calls booked yet. When someone is interested, open times are drafted for you to approve.</p></div>}</section>
    <section><h2>Agreeing a time</h2>{open.length ? <div className="scroll"><table className="ledger"><thead><tr><th>Company</th><th>Times offered</th><th>Status</th></tr></thead><tbody>{open.map((m) => <tr key={m.id}><td><CompanyLink id={m.company_id} name={m.name} /><div className="small soft">{m.pname}</div></td><td className="num small">{m.offered.map((o: string) => <div key={o}>{fmtSlot(o)}</div>)}</td><td><StatusText s={m.cstatus} /></td></tr>)}</tbody></table></div> : <p className="soft">No times are being discussed.</p>}</section></>;
}
