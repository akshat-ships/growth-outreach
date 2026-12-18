/** Agent 8, Scheduling. The rules live in rules/slots.ts and again as database constraints. */
import { createHash } from 'node:crypto';
import { isDemo, Permanent } from '../config';
import { j, one, q, tx } from '../db';
import { settings } from '../settings';
import { calendarBusy, calendarCreate } from '../connectors/google';
import { demoBusy } from '../demo/data';
import { CALL_MINUTES, checkSlot, findSlots, fmtSlot, PROBLEM, type Range } from '../rules/slots';
import { company, enqueue, log, message, resolveReviews, review, selectedContact, setStatus } from './memory';
import { draftReply } from './outreach';

async function calendar(exceptCompany?: number) {
  const s = await settings(), now = new Date(), to = new Date(+now + 45 * 864e5);
  const busy: Range[] = isDemo() ? demoBusy(now, to) : await calendarBusy(now, to);
  const calls = (await q<{ start_at: Date; end_at: Date }>(`select start_at, end_at from meetings where status in ('agreed','booked') and company_id <> $1`, [exceptCompany ?? 0])).map((m) => ({ start: new Date(m.start_at), end: new Date(m.end_at) }));
  return { busy, calls, gapMinutes: s.gapMinutes, notBefore: new Date(+now + s.leadHours * 36e5), count: s.slotsToOffer, to };
}

export async function proposeSlots(companyId: number, o: { near?: Date; note?: string } = {}): Promise<string> {
  const c = await company(companyId);
  if (!['interested', 'meeting_scheduling', 'needs_review', 'replied'].includes(c.status)) return 'No longer needed';
  if (!o.note && (await one(`select 1 from messages where company_id=$1 and kind='slots' and status in ('draft','approved','sending')`, [companyId]))) return 'Times are already waiting for approval';
  const slots = findSlots({ ...(await calendar(companyId)), near: o.near });
  if (!slots.length) throw new Permanent('No open 30-minute slot in the next three weeks');
  const body = `${o.note ?? 'Good to hear from you.'} Here are some times for a 30-minute call:\n\n${slots.map((s) => `- ${fmtSlot(s)}`).join('\n')}\n\nWhich one suits you, or is another time better?`;
  await tx(async () => {
    await q(`insert into meetings(company_id,contact_id,status,offered) values($1,(select id from contacts where company_id=$1 and selected),'proposing',$2)
      on conflict(company_id) where status <> 'cancelled' do update set offered=excluded.offered`, [companyId, j(slots)]);
    const n = (await one<{ n: number }>(`select count(*)::int n from messages where company_id=$1 and kind='slots'`, [companyId]))!.n;
    await draftReply(companyId, body, 'slots', `slots:${companyId}:${n}`, { slots });
    if (c.status !== 'meeting_scheduling') await setStatus(companyId, 'meeting_scheduling', `${slots.length} open times found, waiting for your approval to send`, 'Scheduling');
  });
  return `${slots.length} times ready to send`;
}

export async function handleTimeReply(messageId: number): Promise<string> {
  const m = await message(messageId), a = m.analysis, id = m.company_id, c = await company(id);
  const meeting = await one<{ offered: string[]; status: string }>(`select * from meetings where company_id=$1 and status <> 'cancelled'`, [id]);
  if (meeting && meeting.status !== 'proposing') return 'A time is already agreed';
  const cal = await calendar(id);
  const iso = a.intent === 'accepts_time' ? meeting?.offered[a.slot - 1] : a.time, start = iso ? new Date(iso) : null;
  if (!start || isNaN(+start)) { await setStatus(id, 'needs_review', 'The requested time could not be read', 'Scheduling'); await review('ambiguous', `Which time does ${c.name} mean?`, a.summary, { companyId: id, messageId }); return 'Asked a person'; }
  if (start > cal.to) { await review('ambiguous', `${c.name} suggested a date more than six weeks away`, fmtSlot(start), { companyId: id, messageId }); return 'Asked a person'; }

  const problem = checkSlot(start, cal);
  if (problem) {
    const why = problem === 'busy' || problem === 'gap' ? "I'm not free then." : `${fmtSlot(start).split(',')[0]} doesn't work because ${PROBLEM[problem]}.`;
    await log('Scheduling', `${fmtSlot(start)} is not possible: ${PROBLEM[problem]}`, { companyId: id });
    return proposeSlots(id, { near: start, note: `Thanks for getting back to me. ${why}` });
  }
  if (a.intent === 'accepts_time') { await agree(id, start); return `Agreed on ${fmtSlot(start)}`; }
  // Their suggestion is only half an agreement. The Growth Lead gives the other half.
  if (!meeting) await q(`insert into meetings(company_id,contact_id,status) values($1,(select id from contacts where company_id=$1 and selected),'proposing') on conflict do nothing`, [id]);
  if (c.status !== 'meeting_scheduling') await setStatus(id, 'meeting_scheduling', `They suggested ${fmtSlot(start)}`, 'Scheduling');
  await review('meeting_time', `${c.name} suggested ${fmtSlot(start)}`, `That time is open and follows your rules.${a.timezone_stated ? '' : ' They did not name a time zone, so IST was assumed.'} Accepting books the call and sends the invitation.`, { companyId: id, messageId, payload: { start: start.toISOString() } });
  return 'Open, waiting for you to accept';
}

/** Both sides have said yes to this time. Rules are checked again at this moment, then by the database. */
export async function agree(companyId: number, start: Date) {
  const p = checkSlot(start, await calendar(companyId));
  if (p) throw new Permanent(`${fmtSlot(start)} can no longer be booked: ${PROBLEM[p]}`);
  const s = await settings(), end = new Date(+start + CALL_MINUTES * 60000);
  try {
    await tx(async () => {
      const r = await one<{ id: number }>(`update meetings set status='agreed', start_at=$2, end_at=$3, block_until=$4 where company_id=$1 and status='proposing' returning id`, [companyId, start, end, new Date(+end + Math.max(1, s.gapMinutes) * 60000)]);
      if (!r) throw new Permanent('There is no open call to confirm for this company');
      await resolveReviews(companyId, ['meeting_time', 'ambiguous'], `Agreed on ${fmtSlot(start)}`);
      await log('Scheduling', `Both sides agreed on ${fmtSlot(start)}`, { companyId });
      await enqueue('schedule.book', { meetingId: r.id }, { companyId });
    });
  } catch (e: any) {
    if (e.code === '23P01') throw new Permanent('Another introductory call was just agreed too close to that time');
    throw e;
  }
}

export async function book(meetingId: number): Promise<string> {
  const m = await one<any>('select * from meetings where id=$1', [meetingId]);
  if (!m || m.status !== 'agreed') return 'Nothing to book';
  const c = await company(m.company_id), p = await selectedContact(m.company_id), s = await settings();
  if (!p?.email) throw new Permanent('The contact has no email address');
  const eid = 'gops' + createHash('sha256').update(`${c.domain}|${m.id}|${+new Date(m.start_at)}`).digest('hex').slice(0, 28);
  const ev = isDemo() ? { id: eid, link: null } : await calendarCreate({ id: eid, start: new Date(m.start_at), end: new Date(m.end_at), attendee: p.email,
    title: `${c.name} and Sprinto: introductory call`, description: `A 30-minute introduction between ${p.name} (${p.title}, ${c.name}) and ${s.senderName} (${s.senderTitle}).` });
  await tx(async () => {
    await q(`update meetings set status='booked', event_id=$2, event_link=$3, simulated=$4 where id=$1`, [m.id, ev.id, ev.link, isDemo()]);
    if (c.status !== 'meeting_scheduling') await setStatus(c.id, 'meeting_scheduling', 'Time agreed', 'Scheduling');
    await setStatus(c.id, 'meeting_booked', `${isDemo() ? 'Simulated booking for' : 'Booked and invited for'} ${fmtSlot(m.start_at)}`, 'Scheduling');
  });
  return `Booked ${fmtSlot(m.start_at)}`;
}
