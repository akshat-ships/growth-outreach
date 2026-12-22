/**
 * Booking links. Each one is signed for one person at one company, so nobody can guess or change it,
 * and it stops working when it expires, when they opt out, or when the contact changes.
 * Fetching a link never books anything: mail scanners do that too. A link for one time is booked by the page itself,
 * once it is open in front of someone; the general link shows every open time to choose from.
 */
import { createHmac } from 'node:crypto';
import { isDemo, keys } from './config';
import { same } from './auth';
import { composeEmail, type Composed } from './rules/email-html';

const DAYS = 30;
const sign = (s: string) => createHmac('sha256', `booking|${keys.secret() || (isDemo() ? 'demo' : '')}`).update(s).digest('base64url').slice(0, 32);

export function bookingToken(companyId: number, contactId: number, now = Date.now()): string {
  const b = [companyId, contactId, Math.floor(now / 864e5) + DAYS].map((n) => n.toString(36)).join('-');
  return `${b}.${sign(b)}`;
}
export function readToken(t: string, now = Date.now()): { companyId: number; contactId: number } | null {
  const [b, sig, more] = t.split('.');
  if (!b || !sig || more !== undefined || !same(sig, sign(b))) return null;
  const [companyId, contactId, until] = b.split('-').map((x) => parseInt(x, 36));
  return until >= now / 864e5 ? { companyId, contactId } : null;
}
/** Links only go in emails when the prospect could open them: a real https address, signed with a real secret. */
export const canLink = () => isDemo() || (!!keys.secret() && keys.appUrl().startsWith('https://'));
export const bookingUrl = (companyId: number, contactId: number, start?: Date | string) =>
  `${keys.appUrl()}/book/${bookingToken(companyId, contactId)}${start ? `?t=${Math.round(+new Date(start) / 60_000).toString(36)}` : ''}`;
export const timeParam = (t?: string) => { const n = parseInt(t ?? '', 36); return Number.isFinite(n) && n > 0 ? new Date(n * 60_000) : null; };

/** The email as it leaves: the approved text, plus buttons for the times and the call it is about. */
export function compose(m: { company_id: number; contact_id: number | null; body: string; facts: any }): Composed {
  const f = m.facts ?? {};
  if (!m.contact_id || !canLink() || (!f.slots?.length && !f.meeting && !f.open_times)) return { text: m.body, html: null };
  const url = (s?: string) => bookingUrl(m.company_id, m.contact_id!, s);
  return composeEmail(m.body, {
    slots: (f.slots ?? []).map((s: string) => ({ start: s, url: url(s) })), all: url(),
    meeting: f.meeting ? { start: f.meeting.start, meet: f.meeting.meet ?? null } : null,
  });
}
