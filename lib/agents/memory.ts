/** Agent 5, Database and Memory. The only place that changes a company's status or writes shared records. */
import { createHash } from 'node:crypto';
import { j, one, q, tx } from '../db';
import { canMove, STATUS, type Status } from '../rules/status';

export type Company = {
  id: number; name: string; domain: string; website: string; description: string | null; category: string | null;
  stage: string | null; stage_verified: boolean; status: Status; status_reason: string | null; suppressed: boolean;
  snooze_until: Date | null; stage1: any; stage2: any; facts: any; fetches: number; run_id: number | null; researched_at: Date | null; created_at: Date; updated_at: Date;
};
export type Contact = {
  id: number; company_id: number; name: string; title: string; rank: number | null; role: string | null; rationale: string;
  source: string; source_url: string | null; selected: boolean; email: string | null; email_status: string | null; email_score: number | null; email_source: string | null; research: any;
};
export type Message = {
  id: number; company_id: number; contact_id: number | null; direction: 'in' | 'out'; kind: 'intro' | 'follow_up' | 'reply' | 'slots' | 'confirm' | 'incoming';
  subject: string; body: string; ai_subject: string | null; ai_body: string | null; status: string; approved_hash: string | null; approved_at: Date | null; approved_by: 'person' | 'agent' | null; sent_to: string | null;
  facts: any; analysis: any; provider_id: string | null; thread_id: string | null; rfc_id: string | null; simulated: boolean; at: Date;
};

export const company = async (id: number) => {
  const c = await one<Company>('select * from companies where id=$1', [id]);
  if (!c) throw new Error(`Company ${id} not found`);
  return c;
};
export const selectedContact = (companyId: number) => one<Contact>('select * from contacts where company_id=$1 and selected', [companyId]);
export const message = async (id: number) => {
  const m = await one<Message>('select * from messages where id=$1', [id]);
  if (!m) throw new Error(`Message ${id} not found`);
  return m;
};
export const thread = (companyId: number) =>
  q<Message>(`select * from messages where company_id=$1 and status in ('sent','received') order by at, id`, [companyId]);

export async function log(agent: string, text: string, o: { companyId?: number; runId?: number | null; by?: 'agent' | 'person'; from?: string; to?: string } = {}) {
  await q('insert into activity(agent,text,company_id,run_id,by,from_status,to_status) values($1,$2,$3,$4,$5,$6,$7)',
    [agent, text, o.companyId ?? null, o.runId ?? null, o.by ?? 'agent', o.from ?? null, o.to ?? null]);
}

/** Move a company to a new status. Illegal moves throw, so the record cannot drift from what happened. */
export async function setStatus(companyId: number, to: Status, reason: string, agent: string, by: 'agent' | 'person' = 'agent') {
  await tx(async () => {
    const c = await one<Company>('select * from companies where id=$1 for update', [companyId]);
    if (!c) throw new Error('Company not found');
    if (!canMove(c.status, to)) throw new Error(`Cannot move ${c.name} from ${STATUS[c.status]} to ${STATUS[to]}`);
    if (c.status === 'rejected' && to !== 'rejected' && by !== 'person') throw new Error(`${c.name} declined. Only a person can reopen it.`);
    await q('update companies set status=$2, status_reason=$3, updated_at=now() where id=$1', [companyId, to, reason]);
    if (c.status !== to) {
      await log(agent, reason, { companyId, by, from: c.status, to });
      await enqueue('crm.sync', { companyId }, { companyId });
    }
  });
}

export const dedupeKey = (...p: (string | number | null | undefined)[]) => createHash('sha256').update(p.join('|').toLowerCase()).digest('hex').slice(0, 24);

/** Queue work for another agent. The same queued task is never added twice. */
export async function enqueue(type: string, payload: Record<string, unknown>, o: { companyId?: number; runId?: number | null; after?: Date } = {}) {
  const key = `${type}:${Object.values(payload).join(':')}`;
  await q(`insert into tasks(type,payload,key,company_id,run_id,run_after) values($1,$2,$3,$4,$5,coalesce($6,now()))
           on conflict (key) where status='queued' do nothing`,
    [type, j(payload), key, o.companyId ?? null, o.runId ?? null, o.after ?? null]);
}

export async function review(kind: string, title: string, detail: string, o: { companyId?: number; messageId?: number; payload?: unknown } = {}) {
  await q(`insert into reviews(kind,title,detail,company_id,message_id,payload) values($1,$2,$3,$4,$5,$6)
    on conflict (coalesce(company_id,0), kind) where resolved_at is null
    do update set title=excluded.title, detail=excluded.detail, message_id=excluded.message_id, payload=excluded.payload, created_at=now()`,
    [kind, title, detail, o.companyId ?? null, o.messageId ?? null, j(o.payload ?? {})]);
}
export const resolveReviews = (companyId: number, kinds: string[] | null, resolution: string) =>
  q(`update reviews set resolved_at=now(), resolution=$2 where company_id=$1 and resolved_at is null and ($3::text[] is null or kind = any($3))`, [companyId, resolution, kinds]);

export type NewDraft = { companyId: number; contactId: number; kind: Message['kind']; subject: string; body: string; dedupe: string; facts?: unknown };
/** Store a draft once. Returns null when this draft already exists. */
export async function saveDraft(d: NewDraft): Promise<number | null> {
  const r = await one<{ id: number }>(`insert into messages(company_id,contact_id,direction,kind,subject,body,ai_subject,ai_body,status,dedupe,facts)
    values($1,$2,'out',$3,$4,$5,$4,$5,'draft',$6,$7) on conflict(dedupe) do nothing returning id`,
    [d.companyId, d.contactId, d.kind, d.subject, d.body, d.dedupe, j(d.facts ?? {})]);
  return r?.id ?? null;
}
export const dropDrafts = (companyId: number) => q(`update messages set status='discarded' where company_id=$1 and status in ('draft','approved')`, [companyId]);
