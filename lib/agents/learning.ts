/** Agent 10, Feedback and Learning. A single edit is a note; the same edit across several companies is a preference. */
import { j, one, q, tx } from '../db';
import { settings } from '../settings';
import { changeRatio, observe, type Observation } from '../rules/email';
import { company, log, message } from './memory';

export async function learnFromEdit(messageId: number): Promise<string> {
  const m = await message(messageId);
  if (!m.ai_body) return 'Not written by the app';
  const c = await company(m.company_id), obs = observe(m.ai_body, m.body, c.name), need = (await settings()).learnAfter;
  return tx(async () => {
    const fresh = await one(`insert into edits(message_id,company_id,before,after,changed,observations) values($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`, [m.id, c.id, m.ai_body, m.body, changeRatio(m.ai_body!, m.body), j(obs)]);
    if (!fresh) return 'Already studied';
    if (!obs.length) return 'Approved with no change to learn from';
    for (const o of obs.filter((x) => x.scope === 'style')) {
      const same = await q<{ company_id: number; o: Observation }>(`select e.company_id, x as o from edits e, jsonb_array_elements(e.observations) x where x->>'key' = $1 order by e.id desc`, [o.key]);
      const seen = new Set(same.map((s) => s.company_id)).size, strong = seen >= need;
      const nums = same.slice(0, 5).map((s) => Number((s.o.value as any)?.max_words)).filter((n) => n > 0).sort((a, b) => a - b);
      const value = nums.length ? { max_words: nums[Math.floor(nums.length / 2)] } : o.value ?? {};
      const old = await one<{ state: string }>('select state from preferences where key=$1', [o.key]);
      if (!old) await q(`insert into preferences(key,category,rule,state,origin,value) values($1,$2,$3,$4,'learned',$5)`, [o.key, o.category, o.rule, strong ? 'active' : 'watching', j(value)]);
      else if (old.state !== 'off' && strong) await q(`update preferences set state='active', value=value || $2, updated_at=now() where key=$1`, [o.key, j(value)]); // a preference she switched off stays off
      if (strong && old?.state !== 'active' && old?.state !== 'off') await log('Feedback and learning', `Now applying: ${o.rule}`);
    }
    await log('Feedback and learning', obs.map((o) => o.note + (o.scope === 'company' ? ' (kept to this company)' : '')).join('. '), { companyId: c.id });
    return `${obs.length} observations`;
  });
}
/** How often each preference has been seen, by company. */
export const seenCounts = async () => Object.fromEntries((await q<{ key: string; n: number }>(`select x->>'key' as key, count(distinct e.company_id)::int n from edits e, jsonb_array_elements(e.observations) x group by 1`)).map((r) => [r.key, r.n]));
