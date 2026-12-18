import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = process.env.TEST_DATABASE_URL ? '' : 'memory'; process.env.DEMO_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
import { closeDb, one, q } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve, sendMessage, sweepFollowUps } from '@/lib/agents/outreach';
import { receive } from '@/lib/agents/reply';
import { agree } from '@/lib/agents/scheduling';
import { addContactByHand } from '@/lib/agents/contact';
import { addManualEvidence } from '@/lib/agents/research';
import { setStatus, thread } from '@/lib/agents/memory';
import { addBusinessDays, fmtSlot, istDay } from '@/lib/rules/slots';

const co = (name: string) => one('select * from companies where name=$1', [name]);
const draft = async (name: string) => one(`select * from messages where company_id=$1 and status='draft' order by id desc limit 1`, [(await co(name)).id]);
const approveDraft = async (name: string, edit = (b: string) => b) => { const d = await draft(name); await approve(d.id, d.subject, edit(d.body)); await drain(); return d; };
let n = 0;
const reply = async (name: string, body: string, auto = false) => { const c = await co(name); await receive(c.id, { subject: 'Re', body, providerId: `t${++n}`, threadId: `demo-${c.id}`, auto }); await drain(); return co(name); };

beforeAll(async () => { await startRun('schedule', istDay()); await drain(); });
afterAll(closeDb);

describe('discovery to draft', () => {
  it('shortlists ten unique companies and explains the rest', async () => {
    expect((await one('select count(*)::int n from companies')).n).toBe(10);
    const c = await q('select name, outcome from candidates');
    expect(c.filter((x) => x.name === 'Harborlane')).toHaveLength(1);
    expect(Object.fromEntries(c.map((x) => [x.name, x.outcome]))).toMatchObject({ Pogocart: 'rejected', Mistwood: 'rejected', Grandpike: 'rejected', Ivorytide: 'hold' });
    expect((await q('select * from company_sources where company_id=$1', [(await co('Harborlane')).id])).length).toBe(2);
  });
  it('runs the schedule once a day, and a second run adds nobody twice', async () => {
    expect(await startRun('schedule', istDay())).toBeNull();
    await startRun('manual', istDay()); await drain();
    expect((await one('select count(*)::int n from companies')).n).toBe(10);
  });
  it('lands every company in the right place', async () => {
    const s = Object.fromEntries((await q('select name, status from companies')).map((x) => [x.name, x.status]));
    expect(s).toEqual({ Harborlane: 'pending_approval', Quillstead: 'pending_approval', Fernwick: 'pending_approval', Larkspur: 'pending_approval', Tallybrook: 'contact_unavailable', Oakmarrow: 'needs_review', Copperline: 'not_a_fit', Saltmere: 'not_a_fit', Bramblecast: 'needs_review', Wrenfield: 'needs_review' });
    expect(await q(`select type, error from tasks where status in ('failed','blocked')`)).toEqual([]);
  });
  it('follows the contact order and ignores keyword titles', async () => {
    const who = async (x: string) => (await one('select name from contacts where company_id=$1 and selected', [(await co(x)).id])).name;
    expect(await who('Harborlane')).toBe('Meera Kulkarni'); expect(await who('Quillstead')).toBe('Daniel Osei');
    expect(await who('Fernwick')).toBe('Marcus Lindqvist'); expect(await who('Larkspur')).toBe('Elena Popescu');
  });
  it('writes drafts that pass every check', async () => { for (const m of await q(`select facts from messages where kind='intro'`)) expect(m.facts.checks.filter((c: any) => !c.ok)).toEqual([]); });
});

describe('approval', () => {
  it('sends nothing without it', async () => {
    const d = await draft('Harborlane');
    await sendMessage(d.id);
    expect((await one('select status from messages where id=$1', [d.id])).status).toBe('draft');
    await expect(q(`update messages set status='sent' where id=$1`, [d.id])).rejects.toThrow(/approval_required/);
  });
  it('refuses text that changed after approval, and never sends twice', async () => {
    const d = await approveDraft('Harborlane');
    expect((await co('Harborlane')).status).toBe('email_sent');
    await sendMessage(d.id);
    await expect(approve(d.id, 'x', 'y')).rejects.toThrow(/no longer waiting/);
    expect((await thread((await co('Harborlane')).id)).length).toBe(1);
    const e = await draft('Larkspur');
    await q(`update messages set status='approved', approved_hash='other' where id=$1`, [e.id]);
    await expect(sendMessage(e.id)).rejects.toThrow(/changed after approval/);
    await q(`update messages set status='draft', approved_hash=null where id=$1`, [e.id]);
  });
  it('hands an interrupted send to a person', async () => {
    const e = await draft('Fernwick');
    await q(`update messages set status='sending', approved_hash='x' where id=$1`, [e.id]);
    await sendMessage(e.id);
    expect((await one('select status from messages where id=$1', [e.id])).status).toBe('send_unknown');
    expect(await one(`select 1 from reviews where kind='send_unknown' and resolved_at is null`)).toBeTruthy();
    await q(`update messages set status='draft', approved_hash=null where id=$1`, [e.id]); await q(`update reviews set resolved_at=now() where kind='send_unknown'`);
  });
});

describe('replies and booking', () => {
  it('interested, then an offered time, becomes one booked call', async () => {
    expect((await reply('Harborlane', 'Sounds interesting, tell me more.')).status).toBe('meeting_scheduling');
    const m = await one(`select * from meetings where company_id=$1`, [(await co('Harborlane')).id]);
    await approveDraft('Harborlane');
    expect((await reply('Harborlane', 'Yes')).status).toBe('needs_review'); // yes to which one?
    await q(`update reviews set resolved_at=now() where resolved_at is null`);
    expect((await reply('Harborlane', `${fmtSlot(m.offered[1]).split(' (')[0]} works for me`)).status).toBe('meeting_booked');
    const b = await q(`select * from meetings where status='booked'`);
    expect(b).toHaveLength(1); expect(+new Date(b[0].start_at)).toBe(+new Date(m.offered[1])); expect(+b[0].end_at - +b[0].start_at).toBe(1800000);
  });
  it('keeps the calendar rules in the database itself', async () => {
    const b = await one(`select * from meetings where status='booked'`), c = (await co('Larkspur')).id;
    const ins = (s: Date, mins = 30) => q(`insert into meetings(company_id,status,start_at,end_at,block_until) values($1,'agreed',$2,$3,$4)`, [c, s, new Date(+s + mins * 6e4), new Date(+s + (mins + 30) * 6e4)]);
    await expect(ins(new Date(+b.start_at + 18e5))).rejects.toThrow(/never_back_to_back/);
    await expect(ins(new Date('2027-01-09T11:00:00+05:30'))).rejects.toThrow(/weekdays_only/);
    await expect(ins(new Date('2027-01-11T18:00:00+05:30'))).rejects.toThrow(/ist_hours/);
    await expect(ins(new Date('2027-01-11T11:00:00+05:30'), 60)).rejects.toThrow(/thirty_minutes/);
  });
  it('treats a suggested time as a request, not a booking', async () => {
    await approveDraft('Larkspur');
    const c = await reply('Larkspur', 'Happy to talk. Saturday at 11 am?');
    expect(c.status).toBe('meeting_scheduling');
    expect((await draft('Larkspur')).body).toContain('only held on weekdays');
    await approveDraft('Larkspur');
    const d = addBusinessDays(new Date(), 6), day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(d);
    await reply('Larkspur', `Could we do ${day} at 5 pm?`);
    expect((await one('select status from meetings where company_id=$1', [c.id])).status).toBe('proposing');
    const r = await one(`select * from reviews where kind='meeting_time' and resolved_at is null`);
    await agree(c.id, new Date(r.payload.start)); await drain();
    expect((await co('Larkspur')).status).toBe('meeting_booked');
  });
  it('waits out an out-of-office, then follows up, then stops', async () => {
    await approveDraft('Quillstead');
    const back = addBusinessDays(new Date(), 8), c = await reply('Quillstead', `I am out of office until ${back.getUTCDate()} ${back.toLocaleString('en', { month: 'long', timeZone: 'UTC' })}.`, true);
    expect(c.status).toBe('email_sent'); expect(+c.snooze_until).toBeGreaterThan(+back);
    await sweepFollowUps(back); expect((await co('Quillstead')).status).toBe('email_sent');
    await sweepFollowUps(addBusinessDays(back, 2)); await drain(); expect((await co('Quillstead')).status).toBe('follow_up_due');
    await approveDraft('Quillstead');
    await sweepFollowUps(addBusinessDays(new Date(), 1)); expect((await co('Quillstead')).status).toBe('email_sent');
    await sweepFollowUps(addBusinessDays(new Date(), 8)); await drain(); await approveDraft('Quillstead');
    await sweepFollowUps(addBusinessDays(new Date(), 20)); expect((await co('Quillstead')).status).toBe('no_response');
  });
  it('never invents a product answer', async () => {
    await approveDraft('Fernwick');
    expect((await reply('Fernwick', 'Does Sprinto support FedRAMP?')).status).toBe('needs_review');
    expect(await draft('Fernwick')).toBeUndefined();
    await q(`update reviews set resolved_at=now() where resolved_at is null`);
    await reply('Fernwick', 'Does Sprinto cover ISO 27001?');
    expect((await draft('Fernwick')).body).toContain('ISO 27001');
  });
  it('stops for good after a no', async () => {
    const c = await reply('Fernwick', 'Not interested, thanks.');
    expect(c).toMatchObject({ status: 'rejected', suppressed: true });
    expect(await draft('Fernwick')).toBeUndefined();
    await expect(setStatus(c.id, 'interested', 'x', 'x')).rejects.toThrow(/Only a person/);
  });
});

describe('people stay in charge', () => {
  it('learns from repeated edits and keeps single ones as notes', async () => {
    await addContactByHand((await co('Tallybrook')).id, { name: 'Grace Adeyemi', title: 'CEO', email: 'grace@tallybrook.example' }); await drain();
    const short = (b: string) => b.replace(/Would[^?]+\?/, 'Worth a chat?').replace(/^Hi/, 'Hello');
    await approveDraft('Tallybrook', short);
    expect((await one(`select state from preferences where key='greeting'`)).state).toBe('watching');
    for (const x of ['Wrenfield', 'Oakmarrow']) {
      const c = await co(x);
      await addManualEvidence(c.id, { signal: 'compliance', claim: 'SOC 2 planned', quote: 'Founder said so on a podcast', source: 'Podcast', url: null, strength: 3 });
      await addManualEvidence(c.id, { signal: 'enterprise', claim: 'Selling to banks', quote: 'Two banks signed', source: 'Podcast', url: null, strength: 3 });
      await drain();
      if ((await co(x)).status === 'needs_review') { await setStatus(c.id, 'icp_qualified', 'Approved by you', 'You', 'person'); const { findContact } = await import('@/lib/agents/contact'); await findContact(c.id, null); await drain(); }
      if ((await co(x)).status === 'contact_unavailable') { await addContactByHand(c.id, { name: 'Hugo Martel', title: 'CTO', email: 'hugo@wrenfield.example' }); await drain(); }
      await approveDraft(x, short);
    }
    expect(await one(`select state, value from preferences where key='greeting'`)).toMatchObject({ state: 'active', value: { word: 'Hello' } });
    await startRun('websites', istDay(), ['vellichor.example']); await drain();
    expect((await draft('Vellichor')).body).toMatch(/^Hello Kofi,[\s\S]*Worth a (short )?call\?/);
  });
  it('records every step in the CRM once', async () => {
    const d = await q('select dedupe from crm_log'); expect(new Set(d.map((x) => x.dedupe)).size).toBe(d.length);
    expect(await one(`select 1 from crm_log where kind='meeting'`)).toBeTruthy();
    expect(await q(`select type, error from tasks where status in ('failed','blocked') or error is not null`)).toEqual([]);
  });
});
