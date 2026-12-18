export const ROLES = ['Chief Compliance Officer', 'Head of Compliance', 'Security Officer', 'Head of Security', 'CTO', 'CEO'] as const;
export type RoleMatch = { rank: number; role: string; exact: boolean };

// Titles that contain a keyword without holding the responsibility.
const NOT_HOLDER = /\b(assistant|associate|intern|analyst|engineer|specialist|coordinator|advisor|adviser|consultant|former|ex|deputy|sales|marketing|recruit\w*|account|office of|to the (ceo|cto)|chief of staff|physical|guard|investor|manager|evangelist|champion|auditor|representative)\b/i;

const PATTERNS: [RegExp, number, boolean][] = [
  [/\bchief (risk and |trust and |legal and )?compliance officer\b|\bcco\b(?=.*compliance)/i, 1, true],
  [/\bhead of (\w+[ ,&]+(and )?)*compliance\b/i, 2, true],
  [/\b(vp|vice president|director),? (of )?(\w+[ ,&]+(and )?)*compliance\b|\bcompliance (lead|director)\b/i, 2, false],
  [/\bchief (information )?security officer\b|\bciso\b|\bcso\b|\b(information )?security officer\b/i, 3, true],
  [/\bhead of (\w+[ ,&]+(and )?)*security\b/i, 4, true],
  [/\b(vp|vice president|director),? (of )?(\w+[ ,&]+(and )?)*security\b|\bsecurity (lead|director)\b/i, 4, false],
  [/\bcto\b|\bchief technology officer\b/i, 5, true],
  [/\bceo\b|\bchief executive( officer)?\b/i, 6, true],
];

/** Where a title sits in the contact hierarchy, or null if the person doesn't hold one of the roles. */
export function matchRole(title: string): RoleMatch | null {
  const t = title.replace(/\s+/g, ' ').trim();
  if (NOT_HOLDER.test(t)) return null;
  for (const [re, rank, exact] of PATTERNS) if (re.test(t)) return { rank, role: ROLES[rank - 1], exact };
  return null;
}

export type Person = { name: string; title: string };
/** Highest role first; an exact title beats an equivalent one at the same level. */
export function rankPeople<T extends Person>(people: T[]): (T & { match: RoleMatch })[] {
  return people.map((p) => ({ ...p, match: matchRole(p.title) }))
    .filter((p): p is T & { match: RoleMatch } => !!p.match)
    .sort((a, b) => a.match.rank - b.match.rank || Number(b.match.exact) - Number(a.match.exact));
}

export function rationale(p: Person & { match: RoleMatch }, top?: Person & { match: RoleMatch }): string {
  if (top && top.name !== p.name) return `Priority ${p.match.rank} of 6 (${p.match.role}). ${top.name}, ${top.title}, comes first.`;
  const above = ROLES.slice(0, p.match.rank - 1);
  const eq = p.match.exact ? '' : ` "${p.title}" was treated as equivalent to ${p.match.role}.`;
  return (above.length
    ? `Priority ${p.match.rank} of 6. No ${above.length > 1 ? above.slice(0, -1).join(', ') + ' or ' + above.at(-1) : above[0]} was found in the sources checked.`
    : 'Priority 1 of 6, the first choice for this conversation.') + eq;
}
