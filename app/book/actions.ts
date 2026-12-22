'use server';
import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { pickTime } from '@/lib/agents/agent';
import { company, selectedContact } from '@/lib/agents/memory';
import { readToken } from '@/lib/booking';
import { Permanent } from '@/lib/config';
import { recordError } from '@/lib/errors';
import { escalate } from '@/lib/agents/outreach';
import { drain } from '@/lib/orchestrator';
import { fmtSlot } from '@/lib/rules/slots';

const TAKEN = /can no longer be booked|just booked too close|not open for booking/;
export type BookState = { problem: string; taken?: boolean } | null;
/** The only thing a visitor without a sign-in can do: book their own call, with a link signed for them. */
export async function bookTime(_: BookState, f: FormData): Promise<BookState> {
  const token = String(f.get('token') ?? ''), who = readToken(token), start = new Date(String(f.get('time') ?? '').slice(0, 40));
  if (!who || isNaN(+start)) return { problem: 'This link no longer works. Reply to the email and we will find a time.' };
  const [c, p] = [await company(who.companyId), await selectedContact(who.companyId)];
  if (c.suppressed || p?.id !== who.contactId) return { problem: 'This link no longer works. Reply to the email and we will find a time.' };
  try { await pickTime(c.id, start); } catch (e) {
    // Chosen in the email but gone since: now they do need the other times.
    if (f.get('direct') === '1' && e instanceof Permanent && TAKEN.test(e.message)) redirect(`/book/${token}?gone=${Math.round(+start / 60_000).toString(36)}`);
    if (e instanceof Permanent) return TAKEN.test(e.message) ? { problem: 'That time has just been taken. Please pick another.', taken: true } : { problem: e.message };
    await recordError(e, { step: 'reply.process', doing: 'Booking a call', outcome: 'handed', companyId: c.id });
    await escalate(c.id, 'failed', `${c.name} picked a time, but it couldn't be booked`, `They chose ${fmtSlot(start)} on the booking page. ${(e as Error).message}`, { time: start.toISOString() });
    return { problem: "Your time couldn't be confirmed just now. We have your choice and will email you shortly." };
  }
  after(() => drain());
  redirect(`/book/${token}`);
}
