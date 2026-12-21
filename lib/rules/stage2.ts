/**
 * Rubric 2: six signals, 100 points (Session 2).
 * 70+ qualifies, 40 to 69 goes to the Growth Lead, under 40 is dropped.
 * Two facts end the assessment on their own: already certified, or not B2B SaaS.
 */
export const SIGNALS = ['enterprise_pressure', 'compliance_intent', 'growth', 'cert_gap', 'security_buyers', 'cloud_native'] as const;
export type Signal = (typeof SIGNALS)[number];
export const WEIGHT: Record<Signal, number> = { enterprise_pressure: 25, compliance_intent: 25, growth: 15, cert_gap: 15, security_buyers: 10, cloud_native: 10 };
export const SIGNAL_NAME: Record<Signal, string> = {
  enterprise_pressure: 'Enterprise buyer pressure', compliance_intent: 'Active compliance intent', growth: 'Growth momentum',
  cert_gap: 'Certification gap', security_buyers: 'Security-sensitive buyers', cloud_native: 'Cloud-native stack',
};
export const SIGNAL_HELP: Record<Signal, string> = {
  enterprise_pressure: 'Enterprise customers, an enterprise plan, security reviews, SSO or audit logs',
  compliance_intent: 'Preparing for SOC 2 or ISO 27001, or hiring for compliance, GRC or security',
  growth: 'Funded in the last 18 months, or hiring across several roles',
  cert_gap: 'No security certification yet',
  security_buyers: 'Sells to banks, insurers, healthcare, government or other regulated buyers',
  cloud_native: 'A SaaS product running on AWS, Google Cloud or Azure',
};

export type Basis = 'page' | 'snippet' | 'inferred' | 'manual';
export type Ev = { signal: Signal; strength: number; basis: Basis; claim: string; source: string; quote?: string };
// Evidence only seen second-hand cannot carry a signal to its maximum.
const CAP: Record<Basis, number> = { page: 3, manual: 3, snippet: 2, inferred: 1 };

export type Tri = 'yes' | 'no' | 'unknown';
export type Facts = {
  b2b_saas?: { value: Tri; buyer?: string | null; quote?: string; url?: string };
  certification?: { value: 'certified' | 'in_progress' | 'none' | 'unknown'; name?: string | null; quote?: string; url?: string; trust_page_read?: boolean };
  stage?: { funding_stage?: string | null; open_roles?: number | null; enterprise_tier?: boolean | null; quote?: string; url?: string };
  headcount?: { value: number | null; quote?: string; url?: string };
  funded_months_ago?: number | null;
};

export type Verdict = 'qualify' | 'review' | 'drop';
export type Stage2 = {
  verdict: Verdict; total: number; points: Record<Signal, number>;
  reasons: string[]; flags: string[]; stop: string | null; competitor: string | null;
};
const COMPETITORS = /\b(vanta|drata|secureframe|scrut automation|thoropass|sprinto)\b/i;

/** "Is stage known?" is answered by any one of: a named funding stage, five or more open roles, an enterprise tier. */
export const stageKnown = (f: Facts) => !!(f.stage?.funding_stage || (f.stage?.open_roles ?? 0) >= 5 || f.stage?.enterprise_tier);

export function stage2(ev: Ev[], f: Facts, o: { qualifyAt?: number; reviewAt?: number; pagesRead: number } = { pagesRead: 1 }): Stage2 {
  const qualifyAt = o.qualifyAt ?? 70, reviewAt = o.reviewAt ?? 40;
  const best = Object.fromEntries(SIGNALS.map((s) => [s, 0])) as Record<Signal, number>;
  for (const e of ev) best[e.signal] = Math.max(best[e.signal], Math.min(e.strength, CAP[e.basis]));

  // Facts the code can settle without a model.
  const cert = f.certification?.value ?? 'unknown';
  if (cert === 'none' || cert === 'in_progress') best.cert_gap = 3;
  else if (cert === 'unknown') best.cert_gap = Math.max(best.cert_gap, 2);
  if (f.funded_months_ago != null && f.funded_months_ago <= 18) best.growth = 3;
  else if ((f.stage?.open_roles ?? 0) >= 10) best.growth = Math.max(best.growth, 2);

  const points = Object.fromEntries(SIGNALS.map((s) => [s, Math.round((WEIGHT[s] * best[s]) / 3)])) as Record<Signal, number>;
  const total = Object.values(points).reduce((a, b) => a + b, 0);
  const competitor = ev.map((e) => `${e.claim} ${e.quote ?? ''}`.match(COMPETITORS)?.[1]).find(Boolean) ?? null;
  const flags: string[] = [];
  const base = { total, points, competitor, flags };

  if (cert === 'certified') return { ...base, verdict: 'drop', stop: 'certified', reasons: [`Already certified${f.certification?.name ? ` (${f.certification.name})` : ''}.`] };
  if (f.b2b_saas?.value === 'no') return { ...base, verdict: 'drop', stop: 'not_b2b', reasons: ['Does not sell software to businesses.'] };
  if (o.pagesRead === 0) return { ...base, verdict: 'review', stop: null, reasons: ['The company website could not be read.'] };
  if (cert === 'unknown') flags.push('No trust or security page was found, so it is treated as not certified.');
  if (!stageKnown(f)) flags.push('Company stage could not be confirmed.');
  if (competitor) flags.push(`Mentions ${competitor}, so it may already use a compliance tool.`);
  if (f.b2b_saas?.value !== 'yes') return { ...base, verdict: 'review', stop: null, reasons: ['Could not confirm who buys the product.'] };

  const line = `Scores ${total} of 100.`;
  if (total >= qualifyAt && !competitor) return { ...base, verdict: 'qualify', stop: null, reasons: [line] };
  if (total >= qualifyAt) return { ...base, verdict: 'review', stop: null, reasons: [`${line} Qualifies on points, but needs your look.`] };
  if (total >= reviewAt) return { ...base, verdict: 'review', stop: null, reasons: [`${line} Between ${reviewAt} and ${qualifyAt - 1}, so it needs your look.`] };
  return { ...base, verdict: 'drop', stop: null, reasons: [`${line} Under ${reviewAt}.`] };
}
