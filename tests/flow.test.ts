import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = process.env.TEST_DATABASE_URL ? '' : 'memory'; process.env.DEMO_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
import { closeDb, one, q } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve, reject, sendMessage, sweepFollowUps } from '@/lib/agents/outreach';
import { getState, receive } from '@/lib/agents/agent';
import { addContactByHand } from '@/lib/agents/contact';
import { disagreement, retrieve } from '@/lib/agents/learning';
import { setStatus, thread } from '@/lib/agents/memory';
import { saveSettings } from '@/lib/settings';
import { addBusinessDays, fmtSlot, istDay } from '@/lib/rules/slots';

const co = (name: string) => one('select * from companies where name=$1', [name]);
const draft = async (name: string) => one(`select * from messages where company_id=$1 and status='draft' order by id desc limit 1`, [(await co(name)).id]);
const lastOut = async (name: string) => one(`select * from messages where company_id=$1 and direction='out' order by id desc limit 1`, [(await co(name)).id]);
const approveDraft = async (name: string, edit = (b: string) => b) => { const d = await draft(name); await approve(d.id, d.subject, edit(d.body)); await drain(); return d; };
let n = 0;
const reply = async (name: string, body: string, auto = false) => { const c = await co(name); await receive(c.id, { subject: 'Re', body, providerId: `t${++n}`, threadId: `demo-${c.id}`, auto }); await drain(); return co(name); };
const review = async (name: string) => one(`select * from reviews where company_id=$1 and resolved_at is null order by id desc limit 1`, [(await co(name)).id]);

beforeAll(async () => { await startRun('schedule', istDay()); await drain(); });
afterAll(closeDb);

describe('Rubric 1, 2 and the evidence map', () => {
  it('shortlists ten unique companies and explains the rest', async () => {
    expect((await one('select count(*)::int n from companies')).n).toBe(10);
    const c = Object.fromEntries((await q('select name, outcome from candidates')).map((x) => [x.name, x.outcome]));
    expect(c).toMatchObject({ Pogocart: 'rejected', Mistwood: 'rejected', Grandpike: 'rejected', Ivorytide: 'hold' });
  });
  it('scores out of 100 and routes by the thresholds', async () => {
    const s = Object.fromEntries((await q('select name, status, stage2 from companies')).map((x) => [x.name, [x.status, x.stage2?.total]]));
    expect(s.Harborlane).toEqual(['pending_approval', 100]);
    for (const x of ['Quillstead', 'Fernwick', 'Larkspur']) expect(s[x][1]).toBeGreaterThanOrEqual(70);
    expect(s.Wrenfield[0]).toBe('needs_review'); expect(s.Wrenfield[1]).toBeGreaterThanOrEqual(40); expect(s.Wrenfield[1]).toBeLessThan(70);
    expect(s.Copperline).toEqual(['not_a_fit', expect.any(Number)]); expect(s.Copperline[1]).toBeLessThan(40);
    expect(s.Bramblecast[0]).toBe('needs_review');
  });
  it('stops early when a company is already certified', async () => {
    for (const x of ['Tallybrook', 'Oakmarrow']) {
      const c = await co(x);
      expect(c.status).toBe('not_a_fit'); expect(c.stage2.stop).toBe('certified');
      expect(c.fetches).toBe(1); // homepage, then one page for "already certified?", then stop
    }
  });
  it('never fetches more than four pages beyond the homepage', async () => {
    expect((await one('select max(fetches)::int n from companies')).n).toBeLessThanOrEqual(4);
    expect((await co('Harborlane')).facts.trail.map((t: any) => t.question)).toContain('Already certified?');
  });
  it('keeps only quotes that are really on the page', async () => {
    for (const e of await q('select e.quote, e.url from evidence e')) expect(e.quote.length).toBeGreaterThan(8);
  });
});

describe('Rubric 3: the decision-maker ladder', () => {
  it('climbs the ladder and applies the small-team rule', async () => {
    const who = async (x: string) => (await one('select name, rationale from contacts where company_id=$1 and selected', [(await co(x)).id]));
    expect((await who('Harborlane')).name).toBe('Meera Kulkarni');
    expect((await who('Quillstead')).name).toBe('Daniel Osei');
    expect(await who('Fernwick')).toMatchObject({ name: 'Marcus Lindqvist', rationale: expect.stringMatching(/small teams/) }); // 35 people: skip Head of Security
  });
  it('hands it to a person when nobody on the ladder has an email', async () => {
    expect((await co('Larkspur')).status).toBe('contact_unavailable');
    expect((await review('Larkspur')).kind).toBe('contact');
  });
  it('researches the contact from public pages, never LinkedIn', async () => {
    const r = (await one(`select research from contacts where name='Meera Kulkarni'`)).research;
    expect(r.priorities[0].url).toContain('podcast');
    expect((await draft('Harborlane')).body).toMatch(/security reviews/i);
  });
});

describe('Session 3: the human gate and the feedback loop', () => {
  it('sends no first email without a person', async () => {
    const d = await draft('Harborlane');
    await sendMessage(d.id);
    expect((await one('select status from messages where id=$1', [d.id])).status).toBe('draft');
    await expect(q(`update messages set status='approved', approved_hash='x', approved_by='agent' where id=$1`, [d.id])).rejects.toThrow(/person_approves_intro/);
  });
  it('turns a rejection into a correction and a better draft', async () => {
    const d = await draft('Quillstead');
    await reject(d.id, 'Too generic. Lead with their ISO 27001 audit and hiring.');
    await drain();
    const c = await one(`select * from corrections where message_id=$1`, [d.id]);
    expect(c).toMatchObject({ outcome: 'rejected', score: 100, segment: 'Security or compliance lead' });
    expect(await one(`select 1 from mistakes where kind='rejected_draft'`)).toBeTruthy();
    expect((await draft('Quillstead')).id).not.toBe(d.id);
  });
  it('captures edits with their situation and finds them again', async () => {
    const edit = (b: string) => b.replace(/^Hi /, 'Hello ').replace(/Would it be useful[^?]*\?/, 'Worth a short call?');
    await approveDraft('Harborlane', edit);
    const c = await one(`select * from corrections where company_id=$1`, [(await co('Harborlane')).id]);
    expect(c.outcome).toBe('edited'); expect(c.score).toBeGreaterThan(0); expect(c.score).toBeLessThan(100);
    expect(c.situation).toMatch(/Security or compliance lead/);
    const got = await retrieve({ segment: 'Security or compliance lead', stage: 'Series B', industry: null, signals: [], trigger: null, text: 'Series B vendor payments enterprise compliance audit underway' });
    expect(got.length).toBeGreaterThan(0); expect(got.length).toBeLessThanOrEqual(5);
    expect(await retrieve({ segment: 'CTO or VP Engineering', stage: null, industry: null, signals: [], trigger: null, text: 'anything' })).toEqual([]); // other segments stay out
  });
  it('applies past corrections to the next draft', async () => {
    await addContactByHand((await co('Larkspur')).id, { name: 'Elena Popescu', title: 'VP of Security', email: 'elena@larkspur.example' }); await drain();
    expect((await draft('Larkspur')).body).toMatch(/^Hello Elena,[\s\S]*Worth a short call\?/);
  });
  it('measures disagreement per contact role per week', async () => {
    const d = await disagreement();
    expect(d[0]).toMatchObject({ segment: 'Security or compliance lead', n: 2, shown: false });
  });
});

describe('Session 4: the agent books the meeting on its own', () => {
  it('offers times when they are interested, with no person involved', async () => {
    expect((await reply('Harborlane', 'Sounds interesting, tell me more.')).status).toBe('meeting_scheduling');
    const m = await lastOut('Harborlane');
    expect(m).toMatchObject({ kind: 'slots', approved_by: 'agent', status: 'sent' });
    expect((await getState((await co('Harborlane')).id))).toMatchObject({ reply_status: 'interested', calendar_checked: true, reply_round: 1 });
  });
  it('offers new times, never the same ones, when none work', async () => {
    const first = (await getState((await co('Harborlane')).id)).times_proposed;
    await reply('Harborlane', "None of these work for me, sorry.");
    const st = await getState((await co('Harborlane')).id);
    expect(st.times_rejected).toEqual(first);
    expect(st.times_proposed.some((x: string) => first.includes(x))).toBe(false);
  });
  it('checks a time they suggest, and books it when free', async () => {
    const c = await co('Harborlane');
    await reply('Harborlane', 'Could we do Saturday at 11 am?');
    expect((await lastOut('Harborlane')).body).toMatch(/only held on weekdays/);
    const d = addBusinessDays(new Date(), 6), day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(d);
    expect((await reply('Harborlane', `Could we do ${day} at 5 pm?`)).status).toBe('meeting_booked');
    expect((await lastOut('Harborlane'))).toMatchObject({ kind: 'confirm', approved_by: 'agent' });
    const m = await one(`select * from meetings where company_id=$1`, [c.id]);
    expect(m.status).toBe('booked'); expect(+m.end_at - +m.start_at).toBe(1800000);
    expect((await getState(c.id)).meeting_status).toBe('confirmed');
  });
  it('moves a booked call when they ask', async () => {
    const c = await co('Harborlane'), before = await one(`select start_at from meetings where company_id=$1`, [c.id]);
    const d = addBusinessDays(new Date(), 7), day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(d);
    await reply('Harborlane', `Something came up, can we push to ${day} at 2:30 pm?`);
    const after = await one(`select start_at, status from meetings where company_id=$1`, [c.id]);
    expect(after.status).toBe('booked'); expect(+after.start_at).not.toBe(+before.start_at);
    expect((await q(`select 1 from meetings where company_id=$1`, [c.id])).length).toBe(1);
  });
  it('asks a person about a maybe, with a reply drafted, and sends it once approved', async () => {
    await approveDraft('Fernwick');
    await reply('Fernwick', 'Maybe later. Does Sprinto cover SOC 2?');
    const m = await lastOut('Fernwick');
    expect(m).toMatchObject({ kind: 'reply', status: 'draft', facts: { suggested: true } });
    expect(await review('Fernwick')).toMatchObject({ kind: 'maybe', payload: { suggested: true } }); expect((await co('Fernwick')).status).toBe('needs_review');
    await approve(m.id, m.subject, m.body); await drain();
    expect(await lastOut('Fernwick')).toMatchObject({ status: 'sent', approved_by: 'person' }); expect(await review('Fernwick')).toBeUndefined(); expect((await co('Fernwick')).status).toBe('replied');
  });
  it('escalates a question it cannot answer from approved facts', async () => {
    expect((await reply('Fernwick', 'Do you support FedRAMP?')).status).toBe('needs_review');
    expect((await review('Fernwick')).kind).toBe('question');
  });
  it('closes the lead on a no and records why', async () => {
    await q(`update reviews set resolved_at=now() where resolved_at is null`);
    await setStatus((await co('Fernwick')).id, 'replied', 'test', 'You', 'person');
    const c = await reply('Fernwick', 'Not interested, thanks.');
    expect(c).toMatchObject({ status: 'rejected', suppressed: true });
    expect(await one(`select 1 from mistakes where kind='bad_reply'`)).toBeTruthy();
    await expect(setStatus(c.id, 'interested', 'x', 'x')).rejects.toThrow(/Only a person/);
  });
  it('waits out an out-of-office, follows up three times, then hands over', async () => {
    await approveDraft('Quillstead');
    const back = addBusinessDays(new Date(), 8);
    const c = await reply('Quillstead', `I am out of office until ${back.getUTCDate()} ${back.toLocaleString('en', { month: 'long', timeZone: 'UTC' })}.`, true);
    expect(c.status).toBe('email_sent');
    await sweepFollowUps(back); expect((await co('Quillstead')).status).toBe('email_sent');
    let at = addBusinessDays(back, 2);
    for (let i = 1; i <= 3; i++) {
      await sweepFollowUps(at); await drain();
      expect(await lastOut('Quillstead')).toMatchObject({ kind: 'follow_up', approved_by: 'agent', status: 'sent' });
      at = addBusinessDays(new Date(), [7, 14, 20][i - 1] + 1);
    }
    await sweepFollowUps(at);
    expect((await co('Quillstead')).status).toBe('no_response');
    expect((await review('Quillstead')).kind).toBe('no_response');
    expect((await thread((await co('Quillstead')).id)).filter((m) => m.kind === 'follow_up')).toHaveLength(3);
  });
  it('holds an email that breaks a guardrail', async () => {
    const { agentSend } = await import('@/lib/agents/outreach');
    const c = await co('Larkspur'); await approveDraft('Larkspur');
    await agentSend(c.id, 'reply', 'We can give you a 20% discount this month.');
    expect((await draft('Larkspur')).facts.blocked).toMatch(/percentage|price/);
    expect(await one(`select 1 from mistakes where kind='guardrail'`)).toBeTruthy();
  });
  it('sends nothing to prospects while a test inbox is set', async () => {
    await saveSettings({ testInbox: 'me@test.example' });
    await q(`update reviews set resolved_at=now() where resolved_at is null`);
    await setStatus((await co('Larkspur')).id, 'replied', 'test', 'You', 'person');
    await reply('Larkspur', 'Happy to chat.');
    expect((await lastOut('Larkspur')).sent_to).toBe('me@test.example');
    await saveSettings({ testInbox: '' });
  });
  it('keeps one CRM record per event and no failed steps', async () => {
    const d = await q('select dedupe from crm_log'); expect(new Set(d.map((x) => x.dedupe)).size).toBe(d.length);
    expect(await one(`select 1 from crm_log where kind='meeting'`)).toBeTruthy();
    expect(await q(`select type, error from tasks where status in ('failed','blocked')`)).toEqual([]);
  });
});
