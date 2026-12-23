/** Lets a test conversation be run again from the first email, without waiting for new companies. */
import { isDemo, Permanent } from '../config';
import { one, q, tx } from '../db';
import { settings } from '../settings';
import { calendarCancel } from '../connectors/google';
import { company, enqueue, log, resolveReviews, selectedContact } from './memory';

export async function startAgain(companyId: number): Promise<string> {
  const c = await company(companyId), p = await selectedContact(companyId), s = await settings();
  if (!isDemo() && !s.testInbox) throw new Permanent('Set a test inbox in Settings first. Without one, a new first email would go to a real person');
  if (!p?.email) throw new Permanent('This company has no contact with an email');
  if (!isDemo() && (await one(`select 1 from messages where company_id=$1 and status='sent' and not simulated and lower(sent_to)=lower($2) and lower($2)<>lower($3)`, [companyId, p.email, s.testInbox]))) throw new Permanent(`${c.name} was really emailed, so this conversation can't be cleared`);
  if (await one(`select 1 from messages where company_id=$1 and status in ('sending','send_unknown')`, [companyId]) || await one(`select 1 from tasks where company_id=$1 and status='running' and type in ('reply.process','outreach.send')`, [companyId])) throw new Permanent('An email is on its way. Try again in a moment');
  const m = await one<{ event_id: string | null; simulated: boolean }>(`select event_id, simulated from meetings where company_id=$1 and status='booked'`, [companyId]);
  if (m?.event_id && !m.simulated && !isDemo()) await calendarCancel(m.event_id); // before our record goes, so a failure leaves both in place
  await tx(async () => {
    await q(`delete from tasks where company_id=$1 and status <> 'running' and type in ('reply.process','outreach.send','outreach.draft','outreach.follow_up','learning.capture')`, [companyId]);
    await q('update corrections set message_id=null where company_id=$1', [companyId]); // what your edits taught stays
    await resolveReviews(companyId, null, 'Started again');
    await q('update reviews set message_id=null where company_id=$1', [companyId]);
    await q('insert into mail_seen(id) select provider_id from messages where company_id=$1 and provider_id is not null on conflict do nothing', [companyId]); // so old answers aren't picked up as new
    await q('delete from messages where company_id=$1', [companyId]);
    await q('delete from meetings where company_id=$1', [companyId]);
    await q('delete from agent_state where company_id=$1', [companyId]);
    await q(`update activity set agent='Booking page, earlier test' where company_id=$1 and agent='Booking page'`, [companyId]);
    await q(`update companies set status='contact_identified', status_reason='Test started again', suppressed=false, snooze_until=null, updated_at=now() where id=$1`, [companyId]);
    await log('Outreach', 'You started this test conversation again', { companyId, by: 'person', from: c.status, to: 'contact_identified' });
    await enqueue('outreach.draft', { companyId }, { companyId });
  });
  return `${c.name}: starting again. A new first email is being written`;
}
