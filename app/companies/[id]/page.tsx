import Link from 'next/link';
import { notFound } from 'next/navigation';
import { one, q } from '@/lib/db';
import { thread, type Company, type Contact } from '@/lib/agents/memory';
import { SIGNALS } from '@/lib/rules/stage2';
import { ROLES } from '@/lib/rules/poc';
import { fmtSlot } from '@/lib/rules/slots';
import { addContact, addEvidence, cancelMeeting, decide, pickContact, rerun, rewrite } from '../../actions';
import { Submit } from '@/components/client';
import { Review, type ReviewRow } from '@/components/review';
import { ReplyTools, Thread } from '@/components/conversation';
import { type Basis, EMAIL_STATUS, Head, Legend, Out, Pips, SIGNAL_NAME, STATUS, StatusText, Tick, When } from '@/components/ui';

const STATE: Record<string, string> = { found: 'Found', nothing_found: 'Nothing found', blocked: 'Blocked', not_connected: 'Not connected', error: 'Could not read' };
const VERDICT: Record<string, string> = { fit: 'Fits the profile', not_fit: 'Not a fit', more_research: 'Needs more research', review: 'Needs your judgment' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id); if (!Number.isInteger(id) || id < 1 || id > 2e9) notFound();
  const c = await one<Company>('select * from companies where id=$1', [id]); if (!c) notFound();
  const [ev, checks, people, msgs, history, src, reviews, meeting, draft] = await Promise.all([
    q('select * from evidence where company_id=$1 order by strength desc, id', [id]), q('select * from source_checks where company_id=$1 order by source', [id]),
    q<Contact>('select * from contacts where company_id=$1 order by selected desc, rank nulls last, name', [id]), thread(id), q('select * from activity where company_id=$1 order by id desc limit 80', [id]),
    q('select * from company_sources where company_id=$1 order by id', [id]), q<ReviewRow>('select * from reviews where company_id=$1 and resolved_at is null', [id]),
    one(`select * from meetings where company_id=$1 and status in ('agreed','booked')`, [id]), one(`select id from messages where company_id=$1 and status='draft'`, [id])]);
  const sel = people.find((p) => p.selected), sent = msgs.some((m) => m.direction === 'out'), s2 = c.stage2, hid = <input type="hidden" name="company" value={id} />;
  return <>
    <Head title={c.name} actions={<><form action={rerun}>{hid}<Submit>Research again</Submit></form>{!sent && c.status !== 'not_a_fit' && <form action={decide}>{hid}<Submit name="do" value="not_fit">Not a fit</Submit></form>}</>}><Out href={c.website}>{c.domain}</Out>. {c.description ?? ''}</Head>
    <p><StatusText s={c.status} /> <span className="soft">{c.status_reason}</span></p>
    {(reviews.length > 0 || draft) && <section style={{ marginTop: 20 }}>{draft && <div className="item you"><h3>An email is waiting for your approval</h3><p /><Link className="btn" href={`/drafts#m${draft.id}`}>Review the draft</Link></div>}{reviews.map((r) => <Review key={r.id} r={r} here />)}</section>}
    <div className="cols" style={{ marginTop: 28 }}>
      <div>
        <section><h2>{s2 ? `${VERDICT[s2.verdict]}, ${s2.total} of 12` : 'Qualification'}</h2>
          {s2 ? <><p>{s2.summary}</p><p className="soft">{s2.reasons.join(' ')}</p>
            <div className="signals">{SIGNALS.map((s) => <div key={s}><b>{SIGNAL_NAME[s]}</b><Pips n={s2.scores[s]} /></div>)}</div></> : <p className="soft">Not scored yet.</p>}
          <Legend />
          {ev.map((e) => <div className="ev" key={e.id}><Tick basis={e.basis as Basis} /><div><h3>{e.claim} <span className="soft small" style={{ fontWeight: 400 }}>{SIGNAL_NAME[e.signal as 'security']}</span></h3>
            {e.quote && <blockquote>“{e.quote}”</blockquote>}<div className="small soft">{e.why} <Out href={e.url}>{e.source}</Out>, <When d={e.created_at} /></div></div></div>)}
          {!ev.length && <p className="soft">No evidence was found in the sources that could be read.</p>}
          <details style={{ marginTop: 20 }}><summary>Add evidence you found</summary><form action={addEvidence}>{hid}
            <div className="grid2"><label>Signal<select name="signal">{SIGNALS.map((s) => <option key={s} value={s}>{SIGNAL_NAME[s]}</option>)}</select></label><label>Strength<select name="strength" defaultValue="2"><option value="1">Slight</option><option value="2">Clear</option><option value="3">Direct and specific</option></select></label></div>
            <label>What it shows<input name="claim" required maxLength={300} /></label><label>Exact text<textarea name="quote" rows={3} /></label>
            <div className="grid2"><label>Source<input name="source" placeholder="G2, Indeed, Wellfound" /></label><label>Link<input name="url" type="url" /></label></div><Submit>Add evidence</Submit></form></details>
        </section>
        <section id="conversation"><h2>Conversation</h2><Thread messages={msgs} contact={sel?.name ?? 'Contact'} />
          {c.status === 'contact_identified' && !draft && <form action={rewrite}>{hid}<Submit>Write a new intro</Submit></form>}
          <ReplyTools companyId={id} sent={sent} stopped={c.suppressed} /></section>
      </div>
      <div>
        {meeting && <section><h2>Introductory call</h2><p>{fmtSlot(meeting.start_at)}, 30 minutes.{meeting.simulated && ' Simulated booking.'}</p><div className="row">{meeting.event_link && <Out href={meeting.event_link}>Open in Google Calendar</Out>}<form action={cancelMeeting}>{hid}<Submit confirm="Mark this call as cancelled?">Mark as cancelled</Submit></form></div></section>}
        <section id="contact"><h2>Contact</h2>
          {people.map((p) => <div className={`item ${p.selected ? 'sel' : ''}`} key={p.id}><h3>{p.name}</h3><p>{p.title}<br />{p.email ? <>{p.email}<br /><span className="soft">{EMAIL_STATUS[p.email_status ?? ''] ?? p.email_status}{p.email_score != null && `, score ${p.email_score}`}{p.email_source && `, from ${p.email_source}`}</span></> : <span className={p.selected ? 'red' : 'soft'}>No email {p.selected ? 'found' : 'looked up'}</span>}</p>
            <p className="soft">{p.rank ? p.rationale : 'Does not hold one of the six target roles.'} Found in <Out href={p.source_url}>{p.source}</Out>.</p>{!p.selected && !sent && <form action={pickContact}>{hid}<input type="hidden" name="contact" value={p.id} /><Submit>Contact this person instead</Submit></form>}</div>)}
          {!people.length && <p className="soft">Nobody identified yet. The order searched is {ROLES.join(', ')}.</p>}
          {!sent && <details style={{ marginTop: 14 }}><summary>Add a person</summary><form action={addContact}>{hid}<label>Name<input name="name" required /></label><label>Job title<input name="title" required /></label><label>Work email<input name="email" type="email" required /></label><Submit>Use this contact</Submit></form></details>}
        </section>
        <section><h2>Stage 1</h2><p>{c.stage ?? 'Funding stage not stated'}{c.category && `, ${c.category}`}. {c.stage1?.reason}</p><ul className="plain">{src.map((x) => <li key={x.id} className="small" style={{ padding: '4px 0' }}><Out href={x.url}>{x.title}</Out> <span className="soft">{x.source}</span></li>)}</ul></section>
        <section><h2>Sources checked</h2><table className="ledger"><tbody>{checks.map((k) => <tr key={k.source}><td><Out href={k.url}>{k.source}</Out></td><td className="small"><strong className={['blocked', 'error', 'not_connected'].includes(k.state) ? 'red' : ''}>{STATE[k.state]}</strong><br /><span className="soft">{k.detail}</span></td></tr>)}</tbody></table></section>
        <section><h2>History</h2><ul className="plain">{history.map((a) => <li key={a.id} className="small" style={{ padding: '7px 0', borderTop: '1px solid var(--rule)' }}>{a.to_status && a.from_status && <strong>{STATUS[a.to_status as 'replied']}. </strong>}{a.text}<br /><span className="soft">{a.by === 'person' ? 'You' : a.agent}, </span><When d={a.at} /></li>)}</ul></section>
      </div>
    </div>
  </>;
}
