/** Wrong calls the agents made: rejected drafts, wrong contacts, bounces, bad replies, escalations. Technical errors are in lib/errors.ts. */
import { j, q } from '../db';

export type MistakeKind = 'rejected_draft' | 'wrong_contact' | 'bounce' | 'bad_reply' | 'escalation' | 'guardrail' | 'qualification_override' | 'failed_step';
export const MISTAKE_NAME: Record<MistakeKind, string> = {
  rejected_draft: 'Rejected drafts', wrong_contact: 'Wrong contacts', bounce: 'Bounced emails', bad_reply: 'Negative replies',
  escalation: 'Handed to you', guardrail: 'Blocked by a guardrail', qualification_override: 'Rubric overruled', failed_step: 'Failed steps',
};
/** What the engine does with each kind, shown next to it. */
export const MISTAKE_USE: Record<MistakeKind, string> = {
  rejected_draft: 'Kept as a correction with your reason, and shown to the next similar draft.',
  wrong_contact: 'Counted by rung, so you can see if the ladder keeps picking the wrong person.',
  bounce: 'The address is marked invalid and never used again.',
  bad_reply: 'The email that got the no is marked, so similar drafts learn what did not land.',
  escalation: 'Waits on Overview until you decide.',
  guardrail: 'The email was not sent. You decide what to say instead.',
  qualification_override: 'Counted, so the rubric can be checked against your judgement.',
  failed_step: 'Retried where safe. Otherwise it waits for you.',
};
export async function mistake(companyId: number | null, kind: MistakeKind, summary: string, detail = '', payload: unknown = {}) {
  await q('insert into mistakes(company_id,kind,summary,detail,payload) values($1,$2,$3,$4,$5)', [companyId, kind, summary.slice(0, 300), detail.slice(0, 2000), j(payload)]);
}
