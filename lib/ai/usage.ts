/** Counts the tokens each AI call uses, against the step and company it was for. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { q } from '../db';

const doing = new AsyncLocalStorage<{ step: string; companyId: number | null }>();
export const forStep = <T>(step: string, companyId: number | null, fn: () => Promise<T>) => doing.run({ step, companyId }, fn);

/** Never stops the work: a missed count matters less than the step it was counting. */
export async function countTokens(usage: any) {
  const i = Number(usage?.prompt_tokens), o = Number(usage?.completion_tokens);
  if (!Number.isFinite(i) || !Number.isFinite(o)) return;
  const d = doing.getStore();
  await q('insert into ai_usage(step, company_id, tokens_in, tokens_out) values($1,$2,$3,$4)', [d?.step ?? 'other', d?.companyId ?? null, i, o]).catch((e) => console.warn('Token count not saved:', e.message));
}
/** Rupees for a number of tokens, from the prices per million in Settings. Null until prices are set. */
export const rupees = (i: number, o: number, s: { priceIn: number; priceOut: number }) => (s.priceIn || s.priceOut ? (i * s.priceIn + o * s.priceOut) / 1e6 : null);
