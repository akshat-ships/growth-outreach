/** Scheduling rules. IST has no daylight saving, so a fixed offset is exact. */
const IST = 330 * 60_000, MIN = 60_000, DAY = 86_400_000;
export const CALL_MINUTES = 30;
export type Range = { start: Date; end: Date };
export const ist = (d: Date) => new Date(d.getTime() + IST); // read with getUTC*
const fromIst = (dayUtcMs: number, mins: number) => new Date(dayUtcMs + mins * MIN - IST);

export type SlotProblem = 'past' | 'weekend' | 'hours' | 'busy' | 'gap' | 'grid';
export const PROBLEM: Record<SlotProblem, string> = {
  past: 'that time is too soon or already past', weekend: 'calls are only held on weekdays',
  hours: 'calls run between 10:00 AM and 6:00 PM IST', busy: 'the calendar is busy then',
  gap: 'it would sit back-to-back with another introductory call', grid: 'calls start on the quarter hour',
};

export function checkSlot(start: Date, o: { busy: Range[]; calls: Range[]; gapMinutes: number; notBefore: Date }): SlotProblem | null {
  const end = new Date(start.getTime() + CALL_MINUTES * MIN), l = ist(start);
  const mins = l.getUTCHours() * 60 + l.getUTCMinutes();
  if (l.getUTCDay() === 0 || l.getUTCDay() === 6) return 'weekend';
  if (mins < 600 || mins + CALL_MINUTES > 1080) return 'hours';
  if (start < o.notBefore) return 'past';
  if (mins % 15 || l.getUTCSeconds() || l.getUTCMilliseconds()) return 'grid';
  if (o.busy.some((b) => start < b.end && b.start < end)) return 'busy';
  const gap = Math.max(1, o.gapMinutes) * MIN;
  if (o.calls.some((c) => start.getTime() < c.end.getTime() + gap && c.start.getTime() < end.getTime() + gap)) return 'gap';
  return null;
}

/** Offer slots on different days and at different times of day, nearest first. */
export function findSlots(o: { busy: Range[]; calls: Range[]; gapMinutes: number; notBefore: Date; count: number; near?: Date }): Date[] {
  const out: Date[] = [];
  const base = o.near && o.near > o.notBefore ? o.near : o.notBefore;
  const l = ist(base);
  const day0 = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate());
  const starts = [660, 900, 690, 960, 630, 1020, 870, 720, 600, 1050, 780, 840, 810, 930, 990, 750];
  for (let d = 0; d < 21 && out.length < o.count; d++) {
    const order = [...starts.slice(out.length % 2), ...starts.slice(0, out.length % 2)];
    for (const m of order) {
      const s = fromIst(day0 + d * DAY, m);
      if (!checkSlot(s, o)) { out.push(s); break; }
    }
  }
  return out;
}

/** Every open start on the half hour, for the booking page. */
export function openSlots(o: { busy: Range[]; calls: Range[]; gapMinutes: number; notBefore: Date }, workingDays = 10): Date[] {
  const out: Date[] = [], l = ist(o.notBefore), day0 = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate());
  for (let d = 0, left = workingDays; left > 0 && d < 30; d++) {
    const w = new Date(day0 + d * DAY).getUTCDay();
    if (w === 0 || w === 6) continue;
    left--;
    for (let m = 600; m + CALL_MINUTES <= 1080; m += 30) { const s = fromIst(day0 + d * DAY, m); if (!checkSlot(s, o)) out.push(s); }
  }
  return out;
}

const D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const clock = (d: Date) => `${d.getUTCHours() % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${d.getUTCHours() < 12 ? 'AM' : 'PM'}`;
export function fmtSlot(s: Date | string): string {
  const u = new Date(s), l = ist(u);
  return `${D[l.getUTCDay()]} ${l.getUTCDate()} ${M[l.getUTCMonth()]}, ${clock(l)} IST (${clock(u)} UTC)`;
}
export const istDay = (d = new Date()) => ist(d).toISOString().slice(0, 10);

/** Add business days, landing at 10:00 IST. */
export function addBusinessDays(from: Date, n: number): Date {
  const l = ist(from);
  let day = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate());
  while (n > 0) { day += DAY; const w = new Date(day).getUTCDay(); if (w !== 0 && w !== 6) n--; }
  return fromIst(day, 600);
}
