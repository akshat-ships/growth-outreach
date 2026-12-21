/**
 * Rubric 3: the decision-maker ladder (Session 2).
 * Under about 50 people, skip the security and IT rungs and go to the CTO or founder.
 * Nobody on the ladder: a person decides. Never go down to junior staff.
 */
export const RUNGS = ['Security or compliance lead', 'IT or infrastructure lead', 'CTO or VP Engineering', 'Founder or CEO'] as const;
export type RoleMatch = { rank: number; role: string; exact: boolean };

// Titles that contain a keyword without holding the responsibility.
const NOT_HOLDER = /\b(assistant|associate|intern|analyst|engineer|specialist|coordinator|advisor|adviser|consultant|former|ex|deputy|sales|marketing|recruit\w*|account|office of|to the (ceo|cto)|chief of staff|physical|guard|investor|manager|evangelist|champion|auditor|representative|board|member)\b/i;

const PATTERNS: [RegExp, number, boolean][] = [
  [/\bciso\b|\bchief (information )?security officer\b|\bhead of (\w+[ ,&]+(and )?)*(security|compliance)\b|\bchief (risk and |trust and )?compliance officer\b/i, 1, true],
  [/\b(vp|vice president|director),? (of )?(\w+[ ,&]+(and )?)*(security|compliance)\b|\b(security|compliance|grc) lead\b/i, 1, false],
  [/\bhead of (it|information technology|infrastructure|platform)\b|\bdirector,? (of )?(it|information technology|infrastructure)\b|\bcio\b|\bchief information officer\b/i, 2, true],
  [/\b(vp|vice president),? (of )?(it|infrastructure)\b/i, 2, false],
  [/\bcto\b|\bchief technology officer\b|\b(vp|vice president),? (of )?engineering\b/i, 3, true],
  [/\bhead of engineering\b/i, 3, false],
  [/\bceo\b|\bchief executive( officer)?\b|\b(co-?)?founder\b/i, 4, true],
];

export function matchRole(title: string): RoleMatch | null {
  const t = title.replace(/\s+/g, ' ').trim();
  if (NOT_HOLDER.test(t) && !/\b(co-?)?founder\b/i.test(t)) return null;
  for (const [re, rank, exact] of PATTERNS) if (re.test(t)) return { rank, role: RUNGS[rank - 1], exact };
  return null;
}

export const SMALL_TEAM = 50;
export type Person = { name: string; title: string };
/** Best person first. Small teams start at the CTO or founder. */
export function rankPeople<T extends Person>(people: T[], headcount?: number | null): (T & { match: RoleMatch })[] {
  const small = headcount != null && headcount < SMALL_TEAM;
  return people.map((p) => ({ ...p, match: matchRole(p.title) }))
    .filter((p): p is T & { match: RoleMatch } => !!p.match && (!small || p.match.rank >= 3))
    .sort((a, b) => a.match.rank - b.match.rank || Number(b.match.exact) - Number(a.match.exact));
}

export function rationale(p: Person & { match: RoleMatch }, o: { top?: Person; headcount?: number | null } = {}): string {
  if (o.top && o.top.name !== p.name) return `Rung ${p.match.rank} of 4 (${p.match.role}). ${o.top.name}, ${o.top.title}, comes first.`;
  if (o.headcount != null && o.headcount < SMALL_TEAM) return `About ${o.headcount} people, so the rule for small teams applies: go straight to the CTO or founder.`;
  const above = RUNGS.slice(0, p.match.rank - 1);
  const eq = p.match.exact ? '' : ` "${p.title}" was treated as a ${p.match.role}.`;
  return (above.length ? `Rung ${p.match.rank} of 4. Nobody was found for: ${above.join('; ')}.` : 'Rung 1 of 4, the first choice.') + eq;
}
