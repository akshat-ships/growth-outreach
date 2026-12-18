export type Stage1 = {
  outcome: 'pass' | 'reject' | 'hold';
  stage: { value: string | null; ok: boolean | null }; category: { value: string | null; ok: boolean | null };
  reason: string;
};

/** Funding stage stated in text, only when it is written there. */
export function stageInText(t: string): string | null {
  const m = t.match(/\bseries[\s-]+([a-h])\b/i);
  if (m) return `Series ${m[1].toUpperCase()}`;
  return /\b(pre-?seed|seed)\b/i.test(t) ? 'Seed' : null;
}

/** Stage 1 rubric: Series A to C, and B2B software. Anything unknown is held, never passed. */
export function stage1(stage: string | null, b2bSoftware: boolean | null, category: string | null): Stage1 {
  const sOk = stage ? /^Series [ABC]$/.test(stage) : null;
  const r = { stage: { value: stage, ok: sOk }, category: { value: category, ok: b2bSoftware } };
  if (sOk === false) return { ...r, outcome: 'reject', reason: `${stage} is outside Series A to C` };
  if (b2bSoftware === false) return { ...r, outcome: 'reject', reason: `Not B2B software${category ? ` (${category})` : ''}` };
  if (sOk === null) return { ...r, outcome: 'hold', reason: 'Funding stage not stated in any source' };
  if (b2bSoftware === null) return { ...r, outcome: 'hold', reason: 'Could not confirm it sells B2B software' };
  return { ...r, outcome: 'pass', reason: `${stage}, ${category ?? 'B2B software'}` };
}
