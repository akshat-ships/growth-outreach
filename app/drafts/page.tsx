import { q } from '@/lib/db';
import { LABEL, limits } from '@/lib/agents/outreach';
import { checkDraft } from '@/lib/rules/email';
import { isDemo } from '@/lib/config';
import { decide, saveDraftAction } from '../actions';
import { Submit } from '@/components/client';
import { type Basis, CompanyLink, EMAIL_STATUS, Head, Tick } from '@/components/ui';
export default async function Drafts() {
  const rows = await q(`select m.*, c.name, c.stage, p.name pname, p.title ptitle, p.email, p.email_status from messages m join companies c on c.id=m.company_id join contacts p on p.id=m.contact_id where m.status='draft' order by case m.kind when 'slots' then 0 when 'reply' then 1 else 2 end, m.at`);
  const ev = await q(`select * from evidence where company_id = any($1)`, [rows.map((r) => r.company_id)]), l = await limits();
  return <><Head title="Drafts">{rows.length ? 'Edit anything you like. The exact text you approve is what gets sent, and your edits teach the next draft.' : 'Emails appear here when they are ready for you to read.'}</Head>
    {!rows.length && <div className="empty"><p>Nothing is waiting for approval.</p></div>}
    {rows.map((m) => {
      const used = ev.filter((e) => m.facts?.evidence?.includes(e.id));
      const checks = m.kind === 'intro' ? checkDraft(m.body, { maxCta: l.maxCta, maxWords: l.maxWords, avoid: l.avoid, anchors: [m.name, ...ev.filter((e) => e.company_id === m.company_id).map((e) => e.job_title ?? '')] }) : [];
      return <section key={m.id} id={`m${m.id}`} style={{ borderTop: '2px solid var(--ink)', paddingTop: 18 }}><div className="cols">
        <form action={saveDraftAction}><input type="hidden" name="message" value={m.id} />
          <p><CompanyLink id={m.company_id} name={m.name} />, {LABEL[m.kind]} to {m.pname}, {m.ptitle}<br /><span className="small soft">{m.email} ({EMAIL_STATUS[m.email_status] ?? m.email_status})</span></p>
          <label>Subject<input name="subject" defaultValue={m.subject} required maxLength={300} /></label>
          <label>Email<textarea name="body" defaultValue={m.body} rows={Math.min(24, m.body.split('\n').length + 6)} required /></label>
          <div className="row"><Submit className="go" name="do" value="approve">{isDemo() ? 'Approve and send (simulated)' : 'Approve and send'}</Submit><Submit name="do" value="save">Save without sending</Submit><Submit className="quiet" name="do" value="discard">Discard</Submit></div></form>
        <div>{used.length > 0 && <><h3>What it is based on</h3>{used.map((e) => <div className="ev" key={e.id} style={{ borderTop: 0, padding: '8px 0' }}><Tick basis={e.basis as Basis} /><div className="small">“{e.quote}”<div className="soft">{e.source}</div></div></div>)}</>}
          {m.facts?.productFact && <><h3>Approved product fact used</h3><p className="small">{m.facts.productFact}</p></>}
          {m.kind === 'slots' && <><h3>Times offered</h3><p className="small">Open on your calendar, weekdays between 10:00 AM and 6:00 PM IST, and clear of other introductory calls.</p><form action={decide}><input type="hidden" name="company" value={m.company_id} /><Submit name="do" value="other_times">Find other times</Submit></form></>}
          {checks.length > 0 && <><h3 style={{ marginTop: 14 }}>Your writing rules</h3><ul className="checks">{checks.map((c) => <li key={c.label} className={c.ok ? '' : 'no'}><span aria-hidden>{c.ok ? '✓' : '✗'}</span><span>{c.label}{!c.ok && <span className="soft"> (not met)</span>}</span></li>)}</ul></>}</div>
      </div></section>; })}</>;
}
