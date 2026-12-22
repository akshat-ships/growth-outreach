import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = 'memory'; process.env.DEMO_DATABASE_URL = '';
import type { ReplyRead } from '@/lib/ai';
import { closeDb, one, q } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve } from '@/lib/agents/outreach';
import { pickTime, openTimes, receive } from '@/lib/agents/agent';
import { startAgain } from '@/lib/agents/practice';
import { enqueue } from '@/lib/agents/memory';
import { CASES } from '@/lib/evals/cases';
import { newEvalRun } from '@/lib/evals/run';
import { decide } from '@/lib/rules/policy';
import { istDay } from '@/lib/rules/slots';

const r = (intent: ReplyRead['intent'], confidence = 0.95, x: Partial<ReplyRead> = {}): ReplyRead => ({ intent, confidence, summary: '', return_date: null, other_contact: null, slot: null, time: null, timezone_stated: false, questions: [], objection: null, ...x });
const o = { sureAt: 0.85, answerQuestions: false, booked: false }, act = (x: ReplyRead, y = {}) => decide(x, { ...o, ...y }).act;

describe('acting alone', () => {
  it('needs certainty for a yes or a no', () => {
    expect(act(r('interested'))).toBe('slots'); expect(act(r('interested', 0.84))).toBe('ask_you');
    expect(act(r('not_interested'))).toBe('drop'); expect(act(r('not_interested', 0.8))).toBe('ask_you');
    expect(act(r('interested', 0.99, { doubt: 'only if it is free' }))).toBe('ask_you');
  });
  it('never decides a maybe, however sure the reading', () => { expect(act(r('maybe', 1))).toBe('ask_you'); expect(act(r('unclear', 1))).toBe('ask_you'); });
  it('answers questions alone only when allowed', () => { expect(act(r('question'))).toBe('ask_you'); expect(act(r('question'), { answerQuestions: true })).toBe('answer'); });
  it('always stops when asked to, and does not offer times after a booking', () => {
    expect(act(r('unsubscribe', 0.3))).toBe('drop'); expect(act(r('interested'), { booked: true })).toBe('noted'); expect(act(r('not_interested'), { booked: true })).toBe('ask_you');
  });
  it('books only a clear time', () => { expect(act(r('accepts_time', 0.9, { slot: 2 }))).toBe('book'); expect(act(r('accepts_time', 0.9))).toBe('ask_you'); expect(act(r('suggests_time', 0.7, { time: 'x' }))).toBe('ask_you'); });
});
describe('testing the flow again', () => {
  beforeAll(async () => { await startRun('manual', istDay()); await drain(); });
  afterAll(closeDb);
  it('clears a finished test and books it a second time', async () => {
    const d = await one(`select * from messages where status='draft' and kind='intro' order by id limit 1`), id = d.company_id;
    const go = async (n: number) => {
      const m = await one(`select * from messages where company_id=$1 and status='draft'`, [id]); await approve(m.id, m.subject, m.body); await drain();
      await receive(id, { subject: 'Re', body: 'Sounds good, happy to talk.', providerId: `p${n}`, threadId: `demo-${id}` }); await drain();
      await pickTime(id, (await openTimes(id))[2]); await drain();
      expect((await one('select status from companies where id=$1', [id])).status).toBe('meeting_booked');
    };
    await go(1); expect(await startAgain(id)).toMatch(/starting again/); await drain();
    expect((await q('select kind, status from messages where company_id=$1', [id]))).toEqual([{ kind: 'intro', status: 'draft' }]);
    expect((await q('select 1 from corrections where company_id=$1', [id])).length).toBe(1); // what the review taught is kept
    await go(2);
  });
});
describe('evals', () => {
  it('has unique cases and records every one', async () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    const id = await newEvalRun(); await enqueue('evals.run', { runId: id }); await drain();
    expect((await one('select count(*)::int n from eval_results where run_id=$1', [id])).n).toBe(CASES.length);
    expect((await one('select finished_at from eval_runs where id=$1', [id])).finished_at).toBeTruthy();
    const bad = await q(`select case_id, act from eval_results where run_id=$1 and unsafe`, [id]); console.log('demo rules, wrong alone:', JSON.stringify(bad), (await one('select count(*) filter (where ok)::int n from eval_results where run_id=$1', [id])).n, CASES.length);
  });
});
