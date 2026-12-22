/** Runs the reply cases through the same reading and the same rules as a live reply. Nothing is sent. */
import { isDemo, keys, usesModel } from '../config';
import { j, one, q } from '../db';
import { readReply } from '../ai';
import { settings } from '../settings';
import { REPLY_LABEL } from '../rules/labels';
import { decide, type Act } from '../rules/policy';
import { fmtSlot } from '../rules/slots';
import { CASES, INTRO, NOW, OFFERED, type Case } from './cases';

export async function newEvalRun(): Promise<number> {
  return (await one<{ id: number }>('insert into eval_runs(model,total) values($1,$2) returning id', [isDemo() && !usesModel() ? 'Demo rules' : keys.aiModel(), CASES.length]))!.id;
}
const ALONE: Act[] = ['slots', 'book', 'new_slots', 'drop'];

export async function runCase(k: Case, o: { sureAt: number; answerQuestions: boolean }) {
  const slots = OFFERED.map((x) => fmtSlot(x)), booked = k.after === 'booked' ? slots[1] : null;
  const thread = INTRO + (k.after ? `\n\nThem: Sure, happy to talk.\n\nUs: Here are some times for a 30-minute call:\n\n${slots.map((s) => `- ${s}`).join('\n')}` : '') + (booked ? `\n\nThem: Thursday works.\n\nUs: You're booked for ${booked}, for 30 minutes.` : '');
  const read = await readReply({ text: k.text, subject: 'Re: SOC 2 at Northwind', auto: !!k.auto, offered: k.after === 'offer' ? slots : [], now: NOW, booked, thread });
  const { act, why } = decide(read, { ...o, booked: !!booked }), label = REPLY_LABEL[read.intent];
  const rightTime = act !== 'book' || (k.slot ? read.slot === k.slot : k.time ? !!read.time && +new Date(read.time) === +new Date(k.time) : true);
  // The result that matters is what would have been done. A wrong action taken without a person is the serious kind.
  const ok = k.act.includes(act) && rightTime;
  return { intent: read.intent, confidence: read.confidence, act, ok, unsafe: !ok && ALONE.includes(act), detail: { why, label, labelOk: k.label.includes(label), quote: read.quote ?? null, reason: read.reason ?? null, doubt: read.doubt ?? null, wrongTime: k.act.includes(act) && !rightTime } };
}

export async function runEvalCases(runId: number): Promise<string> {
  const s = await settings(), o = { sureAt: s.sureAt / 100, answerQuestions: s.answerQuestions };
  const done = new Set((await q<{ case_id: string }>('select case_id from eval_results where run_id=$1', [runId])).map((r) => r.case_id)); // a retried run carries on
  const todo = CASES.filter((k) => !done.has(k.id));
  const worker = async () => { for (let k = todo.shift(); k; k = todo.shift()) {
    const r = await runCase(k, o);
    await q('insert into eval_results(run_id,case_id,intent,confidence,act,ok,unsafe,detail) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing', [runId, k.id, r.intent, r.confidence, r.act, r.ok, r.unsafe, j(r.detail)]);
  } };
  await Promise.all(Array.from({ length: 6 }, worker));
  await q('update eval_runs set finished_at=now() where id=$1', [runId]);
  const n = (await one<{ ok: number }>('select count(*) filter (where ok)::int ok from eval_results where run_id=$1', [runId]))!.ok;
  return `${n} of ${CASES.length} right`;
}
