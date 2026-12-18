/** Agent 4, Contact Discovery. Follows the role order, then asks Hunter for the address. Never guesses one. */
import { isDemo, keys, NotConnected } from '../config';
import { one, q, tx } from '../db';
import { hunterFind, hunterPeople } from '../connectors/hunter';
import { search } from '../connectors/sources';
import { demoHunter } from '../demo/data';
import { normName } from '../rules/domain';
import { matchRole, rankPeople, rationale } from '../rules/poc';
import { company, enqueue, log, resolveReviews, review, setStatus, type Contact } from './memory';

const addPerson = (companyId: number, p: { name: string; title: string; source: string; url?: string | null; email?: string; status?: string; score?: number | null }) =>
  q(`insert into contacts(company_id,name,title,source,source_url,email,email_status,email_score,email_source) values($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict(company_id, lower(name)) do update set email=coalesce(contacts.email,excluded.email), email_status=coalesce(contacts.email_status,excluded.email_status),
       email_score=coalesce(contacts.email_score,excluded.email_score), email_source=coalesce(contacts.email_source,excluded.email_source)`,
    [companyId, p.name, p.title, p.source, p.url ?? null, p.email ?? null, p.status ?? null, p.score ?? null, p.email ? 'Hunter' : null]);

export async function findContact(companyId: number, runId: number | null): Promise<string> {
  const c = await company(companyId);
  if (!isDemo() && !keys.hunter()) throw new NotConnected('Hunter', 'contact emails cannot be found');
  for (const p of isDemo() ? demoHunter(c.domain) : await hunterPeople(c.domain)) await addPerson(companyId, { ...p, source: 'Hunter' });
  if (!isDemo() && keys.serper()) {
    const hits = await search(`site:linkedin.com/in "${c.name}" ("head of compliance" OR "chief compliance officer" OR "head of security" OR CISO OR CTO OR CEO)`, 10);
    for (const h of hits) {
      // "Jane Doe - Head of Compliance - Acme | LinkedIn". Skip any result that doesn't name this company.
      const [name, title, org] = h.title.replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s+[-–]\s+/);
      const role = org ? title : title?.match(/^(.+?) at (.+)$/)?.[1], at = org ?? title?.match(/^(.+?) at (.+)$/)?.[2];
      if (name && role && at && /^[\p{L}.' -]{4,60}$/u.test(name) && normName(at).startsWith(normName(c.name)) && matchRole(role)) await addPerson(companyId, { name, title: role, source: 'LinkedIn search result', url: h.link });
    }
  }
  const ranked = rankPeople(await q<Contact>('select * from contacts where company_id=$1', [companyId]));
  await q('update contacts set rank=null, role=null where company_id=$1', [companyId]);
  for (const p of ranked) await q('update contacts set rank=$2, role=$3, rationale=$4 where id=$1', [p.id, p.match.rank, p.match.role, rationale(p, ranked[0])]);
  if (!ranked.length) {
    await setStatus(companyId, 'contact_unavailable', 'Nobody in the six target roles was found', 'Contact discovery');
    await review('contact', `No contact found at ${c.name}`, 'None of the six target roles could be identified. Add a person by hand or leave it here.', { companyId });
    return 'Nobody found';
  }
  return choose(companyId, ranked[0].id, runId);
}

/** Make one person the contact, find their email, and say plainly when there isn't one. */
export async function choose(companyId: number, contactId: number, runId: number | null = null, by: 'agent' | 'person' = 'agent'): Promise<string> {
  const c = await company(companyId);
  await tx(async () => {
    await q('update contacts set selected=false where company_id=$1 and selected', [companyId]);
    await q('update contacts set selected=true where id=$1 and company_id=$2', [contactId, companyId]);
    await q(`update messages set status='discarded' where company_id=$1 and kind='intro' and status='draft' and contact_id<>$2`, [companyId, contactId]);
  });
  let p = (await one<Contact>('select * from contacts where id=$1 and company_id=$2', [contactId, companyId]))!;
  if (!p.email && !isDemo()) {
    const e = await hunterFind(c.domain, p.name);
    if (e) { await q(`update contacts set email=$2, email_status=$3, email_score=$4, email_source='Hunter' where id=$1`, [p.id, e.email, e.status, e.score]); p = (await one<Contact>('select * from contacts where id=$1', [p.id]))!; }
  }
  if (!p.email || p.email_status === 'invalid') {
    if (c.status !== 'contact_unavailable') await setStatus(companyId, 'contact_unavailable', `${p.name} (${p.title}) is the right person, but Hunter has no usable email`, 'Contact discovery', by);
    await review('contact', `Find an email for ${p.name}`, `${p.title} at ${c.name}. Hunter had no usable address, and the app does not guess. Enter one you trust or choose someone else.`, { companyId });
    return 'No email';
  }
  await resolveReviews(companyId, ['contact'], `Contact set to ${p.name}`);
  if (!['contact_identified', 'pending_approval'].includes(c.status)) await setStatus(companyId, 'contact_identified', `${p.name}, ${p.title}`, 'Contact discovery', by);
  else if (c.status === 'pending_approval') await setStatus(companyId, 'contact_identified', `Contact changed to ${p.name}`, 'Contact discovery', by);
  if (p.email_status !== 'valid' && p.email_status !== 'entered') await log('Contact discovery', `Email for ${p.name} is not confirmed (${p.email_status?.replace('_', '-')}, score ${p.email_score ?? 'unknown'})`, { companyId });
  await enqueue('outreach.draft', { companyId }, { companyId, runId });
  return `${p.name}, ${p.title}`;
}

export async function addContactByHand(companyId: number, p: { name: string; title: string; email: string }) {
  const m = matchRole(p.title);
  const r = await one<{ id: number }>(`insert into contacts(company_id,name,title,rank,role,rationale,source,email,email_status,email_source) values($1,$2,$3,$4,$5,'Chosen by you','Added by you',$6,'entered','You')
    on conflict(company_id, lower(name)) do update set title=$3, rank=$4, role=$5, email=$6, email_status='entered', email_score=null, email_source='You' returning id`,
    [companyId, p.name, p.title, m?.rank ?? null, m?.role ?? null, p.email]);
  return choose(companyId, r!.id, null, 'person');
}
