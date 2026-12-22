import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = 'memory'; process.env.DEMO_DATABASE_URL = '';
import { closeDb, one, q as q2 } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve } from '@/lib/agents/outreach';
import { getState, receive } from '@/lib/agents/agent';
import { fmtSlot, istDay } from '@/lib/rules/slots';
import { bookingToken, bookingUrl, compose, readToken, timeParam } from '@/lib/booking';
import { composeEmail } from '@/lib/rules/email-html';
import { openTimes, pickTime } from '@/lib/agents/agent';
import { mime } from '@/lib/connectors/google';

const co = (name: string) => one('select * from companies where name=$1', [name]);
const lastOut = async (id: number) => one(`select * from messages where company_id=$1 and direction='out' order by id desc limit 1`, [id]);
let n = 0;
const reply = async (id: number, body: string) => { await receive(id, { subject: 'Re', body, providerId: `b${++n}`, threadId: `demo-${id}`, auto: false }); await drain(); return one('select * from companies where id=$1', [id]); };

beforeAll(async () => { await startRun('schedule', istDay()); await drain(); });
afterAll(closeDb);

describe('A time they accept is booked by code', () => {
  it('books the exact offered time and confirms it', async () => {
    const c = await co('Harborlane');
    const d = await one(`select * from messages where company_id=$1 and status='draft'`, [c.id]);
    await approve(d.id, d.subject, d.body); await drain();
    await reply(c.id, 'Sounds relevant, happy to talk.');
    const offered = (await getState(c.id)).times_proposed;
    expect(offered.length).toBe(3);
    expect((await reply(c.id, 'The second option works for me.')).status).toBe('meeting_booked');
    const m = await one(`select start_at from meetings where company_id=$1 and status='booked'`, [c.id]);
    expect(+m.start_at).toBe(+new Date(offered[1]));
    expect(await lastOut(c.id)).toMatchObject({ kind: 'confirm', status: 'sent' });
    const read = (await one(`select analysis from messages where company_id=$1 and direction='in' order by id desc limit 1`, [c.id])).analysis;
    expect(read.actions).toContain('book_meeting');
    expect(read.human).toBe(false);
  });
});

describe('Booking links', () => {
  it('work only as signed, and expire', () => {
    const t = bookingToken(7, 9); expect(readToken(t)).toEqual({ companyId: 7, contactId: 9 });
    expect(readToken(t.replace(/^7/, '8'))).toBeNull(); expect(readToken(t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'))).toBeNull(); expect(readToken('')).toBeNull(); expect(readToken('a.b.c')).toBeNull();
    expect(readToken(t, Date.now() + 32 * 864e5)).toBeNull();
    expect(+timeParam(new URL(bookingUrl(7, 9, '2026-12-29T05:30:00Z')).searchParams.get('t')!)!).toBe(+new Date('2026-12-29T05:30:00Z')); expect(timeParam('')).toBeNull();
  });
});

describe('The times email', () => {
  const a = '2026-12-29T05:30:00.000Z', b = '2026-12-30T09:30:00.000Z', links = { slots: [{ start: a, url: 'https://x.test/a' }, { start: b, url: 'https://x.test/b' }], all: 'https://x.test/all', meeting: null };
  const body = `Hi <Jo>,\n\nGood to hear.\n\nHere are some times:\n\n- ${fmtSlot(a)}\n- ${fmtSlot(b)}\n\nPick one.\n\n--\nMe & Co`;
  it('makes each time a button, keeps every word, and works as plain text', () => {
    const e = composeEmail(body, links);
    expect(e.html).toContain('href="https://x.test/a"'); expect(e.html).toContain('Tuesday 29 December, 11:00 AM IST'); expect(e.html).toContain('Hi &lt;Jo&gt;,'); expect(e.html).toContain('Me &amp; Co');
    expect(e.text).toContain(`- ${fmtSlot(b)}\n  Book it: https://x.test/b`); expect(e.text).toMatch(/More times: https:\/\/x\.test\/all[\s\S]*--\nMe & Co$/);
  });
  it('gives no button to a time taken out of the text', () => expect(composeEmail(body.replace(`- ${fmtSlot(b)}\n`, ''), links).html).not.toContain('x.test/b'));
  it('sends both versions, and leaves first emails as plain text', () => {
    const m = mime({ from: 'a@b.c', fromName: 'A', to: 'x@y.z', subject: 's', body: 't', html: '<p>h</p>' });
    expect(m).toMatch(/multipart\/alternative; boundary="(=_\w+)"/); expect(m.indexOf('text/plain')).toBeLessThan(m.indexOf('text/html'));
    expect(compose({ company_id: 1, contact_id: 1, body: 'x', facts: { evidence: [1] } }).html).toBeNull();
  });
});

describe('The booking page', () => {
  it('books, moves and confirms with no reply and no person', async () => {
    const c = await co('Quillstead'), d = await one(`select * from messages where company_id=$1 and status='draft'`, [c.id]);
    await approve(d.id, d.subject, d.body); await drain(); await reply(c.id, 'Sounds relevant, happy to talk.');
    const offer = await lastOut(c.id); expect(offer.facts.slots).toHaveLength(3); expect(compose(offer).html!.match(/\/book\//g)!.length).toBe(4);
    const open = await openTimes(c.id); expect(open.length).toBeGreaterThan(20);
    const first = await pickTime(c.id, open[3]); await drain();
    expect((await co('Quillstead')).status).toBe('meeting_booked'); expect(await lastOut(c.id)).toMatchObject({ kind: 'confirm', status: 'sent', facts: { meeting: { start: open[3].toISOString() } } });
    const n = (await one('select count(*)::int n from messages where company_id=$1', [c.id])).n;
    expect((await pickTime(c.id, open[3])).same).toBe(true); await drain(); expect((await one('select count(*)::int n from messages where company_id=$1', [c.id])).n).toBe(n); // pressing twice changes nothing
    await pickTime(c.id, open[9]); await drain();
    const m = await q2(`select start_at from meetings where company_id=$1 and status='booked'`, [c.id]); expect(m).toHaveLength(1); expect(+m[0].start_at).toBe(+open[9]); expect(first.start).not.toBe(open[9].toISOString());
    expect((await lastOut(c.id)).kind).toBe('confirm');
  });
  it('refuses a time that is taken, and never back-to-back with another call', async () => {
    const c = await co('Fernwick'), taken = (await one(`select start_at from meetings where status='booked' order by start_at limit 1`)).start_at;
    expect((await openTimes(c.id)).map(Number)).not.toContain(+taken); await expect(pickTime(c.id, new Date(taken))).rejects.toThrow(/can no longer be booked/); await expect(pickTime(c.id, new Date(Date.now() + 40 * 864e5))).rejects.toThrow(/not open/);
  });
  it('stops after someone opts out', async () => { const c = await co('Fernwick'); await q2('update companies set suppressed=true where id=$1', [c.id]); await expect(pickTime(c.id, (await openTimes(c.id))[0])).rejects.toThrow(/no longer works/); });
});
