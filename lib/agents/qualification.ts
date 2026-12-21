/** Agent 3, ICP Qualification. The verdict comes from the 100-point rubric, so the same evidence always gives the same answer. */
import { j, one, q } from '../db';
import { settings } from '../settings';
import { SIGNAL_NAME, SIGNALS, stage2, type Ev, type Facts, type Signal } from '../rules/stage2';
import { company, enqueue, log, resolveReviews, review, setStatus } from './memory';
import { mistake } from './mistakes';

export async function qualify(companyId: number, runId: number | null): Promise<string> {
  const c = await company(companyId), s = await settings();
  const ev = await q<Ev & { id: number }>('select * from evidence where company_id=$1', [companyId]);
  const pagesRead = (await one<{ n: number }>(`select count(*)::int n from source_checks where company_id=$1 and source='Company website' and state='found'`, [companyId]))!.n;
  const facts = (c.facts ?? {}) as Facts;
  const r = stage2(ev, facts, { qualifyAt: s.qualifyAt, reviewAt: s.reviewAt, pagesRead });
  await q('update companies set stage2=$2, updated_at=now() where id=$1', [companyId, j({ ...r, summary: summary(c.name, c.stage, c.category, ev, r.points, facts) })]);

  // New evidence on a company already in conversation refreshes the score, not the status.
  if (!['researching', 'needs_review', 'not_a_fit', 'icp_qualified', 'contact_unavailable'].includes(c.status)) return 'Score refreshed';
  const why = [...r.reasons, ...r.flags].join(' ');
  if (c.stage1?.category?.ok === false && r.verdict !== 'drop') {
    await review('qualification', `Is ${c.name} B2B software?`, 'Its website suggests it may not sell software to businesses.', { companyId });
    await setStatus(companyId, 'needs_review', 'Stage 1 category does not match', 'ICP qualification');
    return 'review';
  }
  if (r.verdict === 'qualify') {
    await resolveReviews(companyId, ['qualification'], 'Evidence now meets the rubric');
    if (c.status !== 'icp_qualified') await setStatus(companyId, 'icp_qualified', why, 'ICP qualification');
    await enqueue('contact.find', { companyId }, { companyId, runId });
  } else if (r.verdict === 'drop') {
    if (c.status !== 'not_a_fit') await setStatus(companyId, 'not_a_fit', why, 'ICP qualification');
  } else if (c.status !== 'icp_qualified') {
    if (c.status !== 'not_a_fit' && c.status !== 'contact_unavailable') await setStatus(companyId, 'needs_review', why, 'ICP qualification');
    await review('qualification', pagesRead ? `Is ${c.name} a fit? ${r.total} of 100` : `${c.name} needs more research`, why, { companyId });
  } else await log('ICP qualification', why, { companyId });
  return r.verdict;
}

/** A person overruled the rubric. Kept so the rubric can be checked against her judgement. */
export async function overrule(companyId: number, to: 'qualify' | 'drop') {
  const c = await company(companyId), was = c.stage2?.verdict;
  if (was && was !== to && !(was === 'review')) await mistake(companyId, 'qualification_override', `You ${to === 'qualify' ? 'qualified' : 'dropped'} a company the rubric ${was === 'qualify' ? 'qualified' : 'dropped'}`, `${c.name} scored ${c.stage2?.total ?? '?'} of 100.`, { score: c.stage2?.total, to });
}

function summary(name: string, stage: string | null, category: string | null, ev: Ev[], points: Record<Signal, number>, f: Facts): string {
  const best = (s: Signal) => ev.filter((e) => e.signal === s).sort((a, b) => b.strength - a.strength)[0];
  const parts = SIGNALS.filter((s) => points[s] > 0).map((s) => { const e = best(s); return e ? `${e.claim.replace(/[.]$/, '')} (${e.source})` : s === 'cert_gap' ? (f.certification?.value === 'in_progress' ? 'Certification in progress, not held yet' : 'No certification found') : s === 'growth' ? 'Funded in the last 18 months' : ''; }).filter(Boolean);
  const none = SIGNALS.filter((s) => points[s] === 0).map((s) => SIGNAL_NAME[s].toLowerCase());
  return `${name} is ${stage ? `a ${stage} company` : 'a company with no confirmed funding stage'}${category ? ` (${category})` : ''}. ${parts.length ? parts.join('. ') + '.' : ''}${none.length ? ` Nothing found for ${none.join(', ')}.` : ''}`.replace(/\s+/g, ' ');
}
