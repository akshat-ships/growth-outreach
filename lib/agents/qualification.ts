/** Agent 3, ICP Qualification. The verdict comes from the rubric, so the same evidence always gives the same answer. */
import { j, one, q } from '../db';
import { settings } from '../settings';
import { stage2, type Ev, type Signal } from '../rules/stage2';
import { company, enqueue, log, resolveReviews, review, setStatus } from './memory';

const NAMES: Record<Signal, string> = { security: 'security', compliance: 'compliance', enterprise: 'enterprise selling', hiring: 'relevant hiring' };

export async function qualify(companyId: number, runId: number | null): Promise<string> {
  const c = await company(companyId);
  const ev = await q<Ev & { id: number }>('select * from evidence where company_id=$1', [companyId]);
  const read = (await one<{ n: number }>(`select count(*)::int n from source_checks where company_id=$1 and state in ('found','nothing_found')`, [companyId]))!.n;
  const siteRead = !!(await one(`select 1 from source_checks where company_id=$1 and source='Company website' and state='found'`, [companyId]));
  // Without the company's own site there is not enough to call it a poor fit.
  const r = stage2(ev, siteRead ? read : Math.min(read, 1), (await settings()).minScore);
  await q('update companies set stage2=$2, updated_at=now() where id=$1', [companyId, j({ ...r, summary: summary(c.name, c.stage, c.category, ev) })]);

  // New evidence on a company already in conversation updates the score, not the status.
  if (!['researching', 'needs_review', 'not_a_fit', 'icp_qualified', 'contact_unavailable'].includes(c.status)) return 'Score refreshed';
  const why = r.reasons.join(' ');
  if (c.stage1?.category?.ok === false) {
    await review('qualification', `Is ${c.name} B2B software?`, 'Its website suggests it may not sell software to businesses.', { companyId });
    await setStatus(companyId, 'needs_review', 'Stage 1 category does not match', 'ICP qualification');
    return 'review';
  }
  if (r.verdict === 'fit') {
    await resolveReviews(companyId, ['qualification'], 'Evidence now meets the rubric');
    if (c.status === 'not_a_fit' || c.status === 'needs_review' || c.status === 'researching') await setStatus(companyId, 'icp_qualified', why, 'ICP qualification');
    await enqueue('contact.find', { companyId }, { companyId, runId });
  } else if (r.verdict === 'not_fit') {
    if (c.status !== 'not_a_fit') await setStatus(companyId, 'not_a_fit', why, 'ICP qualification');
  } else if (c.status !== 'icp_qualified') {
    if (c.status !== 'not_a_fit' && c.status !== 'contact_unavailable') await setStatus(companyId, 'needs_review', why, 'ICP qualification');
    await review('qualification', r.verdict === 'more_research' ? `${c.name} needs more research` : `Is ${c.name} a fit?`, why, { companyId });
  } else await log('ICP qualification', why, { companyId });
  return r.verdict;
}

function summary(name: string, stage: string | null, category: string | null, ev: Ev[]): string {
  const best = (s: Signal) => ev.filter((e) => e.signal === s).sort((a, b) => b.strength - a.strength)[0];
  const parts = (['security', 'compliance', 'enterprise', 'hiring'] as Signal[]).flatMap((s) => { const e = best(s); return e ? [`${e.claim.replace(/[.]$/, '')} (${e.source})`] : []; });
  const none = (['security', 'compliance', 'enterprise', 'hiring'] as Signal[]).filter((s) => !best(s)).map((s) => NAMES[s]);
  return `${name} is ${stage ? `a ${stage} company` : 'a company with no confirmed funding stage'}${category ? ` (${category})` : ''}. ${parts.length ? parts.join('. ') + '.' : ''}${none.length ? ` Nothing was found for ${none.join(', ')}.` : ''}`.replace(/\s+/g, ' ');
}
