/**
 * Agent 10, Feedback and Learning: Session 3's loop.
 * Act (draft) > Signal (approve, edit, reject) > Capture (before, after, why) > Store (with the situation)
 * > Retrieve (top 5 similar, by words and meaning) > Apply (into the next draft's prompt).
 * Measured by the disagreement score: untouched 0, edited = share of words changed, rejected 100.
 */
import { usesEmbeddings } from '../config';
import { j, one, q } from '../db';
import { settings } from '../settings';
import { describeEdit, type Example } from '../ai';
import { embed } from '../ai/model';
import { changeRatio } from '../rules/email';
import { matchRole } from '../rules/poc';
import { SIGNAL_NAME, type Signal } from '../rules/stage2';
import { company, enqueue, log, message, type Company, type Contact } from './memory';

export type Situation = { segment: string; stage: string | null; industry: string | null; signals: string[]; trigger: string | null; text: string };

/** The context a correction must carry to be found again: who it was for, and what was true about them. */
export function situationOf(c: Company, p: Pick<Contact, 'title'>, ev: { signal: string; claim: string }[]): Situation {
  const segment = matchRole(p.title)?.role ?? 'Other role';
  const signals = [...new Set(ev.map((e) => e.signal))];
  const trigger = ev[0]?.claim ?? null;
  const text = `${segment} (${p.title}) at a ${c.stage ?? 'unknown-stage'} ${c.category ?? 'software'} company. Signals: ${signals.map((s) => SIGNAL_NAME[s as Signal] ?? s).join(', ') || 'none'}. Trigger: ${trigger ?? 'none'}. ${ev.slice(0, 4).map((e) => e.claim).join('. ')}`;
  return { segment, stage: c.stage, industry: c.category, signals, trigger, text };
}

const FLOOR_MEANING = 0.35;
/** Top five past corrections for this situation, or nothing if none is close enough. */
export async function retrieve(sit: Situation, limit = 5): Promise<(Example & { id: number })[]> {
  const terms = [...new Set(sit.text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 30).join(' | ');
  const vec = usesEmbeddings() ? await embed(sit.text).catch(() => null) : null;
  const rows = await q(`
    with c as (select * from corrections where segment = $1 and before not ilike 're:%' /* first emails learn from first emails, not from replies */ and at > now() - interval '180 days'),
    w as (select id, ts_rank(tsv, to_tsquery('english', $2)) s from c where $2 <> '' and tsv @@ to_tsquery('english', $2)),
    m as (select id, 1 - (embedding <=> $3::vector) s from c where $3::text is not null and embedding is not null),
    ranked as (
      select c.*, coalesce(w.s, 0) word, coalesce(m.s, 0) meaning,
        coalesce(1.0 / (60 + rank() over (order by w.s desc nulls last)), 0) * (w.s is not null)::int
        + coalesce(1.0 / (60 + rank() over (order by m.s desc nulls last)), 0) * (m.s >= ${FLOOR_MEANING})::int as rrf
      from c left join w using (id) left join m using (id)
    )
    select * from ranked where word > 0 or meaning >= ${FLOOR_MEANING}
    order by rrf * exp(-extract(epoch from now() - at) / 86400 / 90) desc limit $4`,
    [sit.segment, terms, vec ? `[${vec.join(',')}]` : null, limit]);
  return rows.map((r) => ({ id: r.id, situation: r.situation, before: r.before.split('\n--\n')[0], after: r.after?.split('\n--\n')[0] ?? null, outcome: r.outcome, why: r.why, reply: r.reply }));
}

/** Capture one human signal as a correction: what the system wrote, what was sent instead, and when it applies. */
export async function capture(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (!m.ai_body || m.approved_by === 'agent') return 'Not a reviewed draft';
  if (await one('select 1 from corrections where message_id=$1', [m.id])) return 'Already captured';
  const c = await company(m.company_id), p = await one<Contact>('select * from contacts where id=$1', [m.contact_id]);
  const rejected = m.status === 'rejected';
  const before = `${m.ai_subject}\n\n${m.ai_body}`, after = rejected ? null : `${m.subject}\n\n${m.body}`;
  const ratio = rejected ? 1 : changeRatio(before, after!);
  const outcome = rejected ? 'rejected' : ratio === 0 ? 'approved' : 'edited';
  const score = Math.round(ratio * 1000) / 10;
  const ev = await q(`select signal, claim from evidence where company_id=$1 order by strength desc limit 6`, [c.id]);
  const sit = m.facts?.situation ?? situationOf(c, p ?? { title: 'Unknown' }, ev);
  const d = outcome === 'approved' ? { changes: [], why: 'Approved as written.' } : await describeEdit(before, after, m.facts?.rejected_because ?? null);
  const vec = usesEmbeddings() ? await embed(sit.text).catch(() => null) : null;
  await q(`insert into corrections(message_id,company_id,segment,stage,industry,signals,trigger_,situation,before,after,outcome,score,changes,why,embedding)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (message_id) do nothing`,
    [m.id, c.id, sit.segment, sit.stage, sit.industry, sit.signals, sit.trigger, sit.text, before, after, outcome, score, j(d.changes), d.why, vec ? `[${vec.join(',')}]` : null]);
  if (outcome === 'rejected' && m.kind === 'intro') await enqueue('outreach.draft', { companyId: c.id }, { companyId: c.id });
  if (outcome !== 'approved') await log('Feedback and learning', `Captured: ${d.why}`, { companyId: c.id });
  return `${outcome}, disagreement ${score}`;
}

/** Session 3's warning: approval is not the buyer's verdict. Replies are attached to the email that got them. */
export async function markReply(companyId: number, verdict: 'positive' | 'negative') {
  await q(`update corrections set reply=$2 where company_id=$1 and reply is null`, [companyId, verdict]);
}

/** One number per contact role per week, 0 to 100, lower is better. Hidden until there are enough drafts. */
export async function disagreement() {
  const s = await settings();
  const rows = await q<{ segment: string; week: string; n: number; score: number; edited: number; rejected: number; magnitude: number }>(`
    select segment, to_char(date_trunc('week', at), 'YYYY-MM-DD') week, count(*)::int n, round(avg(score)::numeric, 1)::float score,
      round(100.0 * avg((outcome <> 'approved')::int), 0)::float edited, round(100.0 * avg((outcome = 'rejected')::int), 0)::float rejected,
      coalesce(round(avg(score) filter (where outcome = 'edited')::numeric, 1)::float, 0) magnitude
    from corrections group by 1, 2 order by 2, 1`);
  return rows.map((r) => ({ ...r, shown: r.n >= s.minDrafts, flagged: r.n >= s.minDrafts && r.score > s.flagAbove }));
}
