export const SIGNALS = ['security', 'compliance', 'enterprise', 'hiring'] as const;
export type Signal = (typeof SIGNALS)[number];
export type Ev = { signal: Signal; claim: string; strength: number; basis: 'page' | 'snippet' | 'inferred' | 'manual'; source: string; quote?: string };
export type Verdict = 'fit' | 'not_fit' | 'more_research' | 'review';
export type Stage2 = {
  verdict: Verdict; total: number; threshold: number;
  scores: Record<Signal, number>; reasons: string[]; competitor: string | null; sourcesRead: number;
};
// Evidence we only saw second-hand cannot carry a signal to its maximum.
const CAP = { page: 3, manual: 3, snippet: 2, inferred: 1 } as const;
const COMPETITORS = /\b(vanta|drata|secureframe|scrut automation|thoropass|sprinto)\b/i;

/**
 * Stage 2 rubric. Each signal scores 0 to 3 from its strongest evidence.
 * Fit needs the threshold total, a real security or compliance signal (2+), and a reason to act now
 * (enterprise selling or relevant hiring). Thin research is never read as "not a fit".
 */
export function stage2(ev: Ev[], sourcesRead: number, threshold = 5): Stage2 {
  const scores = { security: 0, compliance: 0, enterprise: 0, hiring: 0 };
  for (const e of ev) scores[e.signal] = Math.max(scores[e.signal], Math.min(e.strength, CAP[e.basis]));
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const hit = ev.map((e) => `${e.claim} ${e.quote ?? ''}`.match(COMPETITORS)?.[1]).find(Boolean) ?? null;
  const base = { total, threshold, scores, competitor: hit, sourcesRead };
  const trust = Math.max(scores.security, scores.compliance);
  const push = Math.max(scores.enterprise, scores.hiring);

  if (total >= threshold && trust >= 2 && push >= 1) {
    if (hit) return { ...base, verdict: 'review', reasons: [`Meets the rubric, but already mentions ${hit}. Check whether they are in the market to switch.`] };
    return { ...base, verdict: 'fit', reasons: [`Scores ${total} of 12 (needs ${threshold}) with a clear ${scores.security > scores.compliance ? 'security' : 'compliance'} signal.`] };
  }
  if (sourcesRead < 2) return { ...base, verdict: 'more_research', reasons: [`Only ${sourcesRead} source${sourcesRead === 1 ? '' : 's'} could be read, which is too little to judge.`] };
  if (total === 0 || (trust === 0 && push <= 1)) return { ...base, verdict: 'not_fit', reasons: ['No visible security or compliance need in the sources read.'] };
  const missing: string[] = [];
  if (total < threshold) missing.push(`Scores ${total} of 12, below the ${threshold} needed.`);
  if (trust < 2) missing.push('Security and compliance signals are weak.');
  if (push < 1) missing.push('No sign of enterprise selling or relevant hiring.');
  return { ...base, verdict: 'review', reasons: missing };
}
