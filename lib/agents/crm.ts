/** Agent 9, CRM Operations. Copies what actually happened into the CRM, once. */
import { isDemo, keys, NotConnected } from '../config';
import { one, q } from '../db';
import * as hs from '../connectors/hubspot';
import { STATUS } from '../rules/status';
import { fmtSlot } from '../rules/slots';
import { company, selectedContact, thread } from './memory';
import { LABEL } from './outreach';

export async function syncCrm(companyId: number): Promise<string> {
  if (!isDemo() && !keys.hubspot()) throw new NotConnected('HubSpot', 'the CRM is not being updated');
  const c = await company(companyId), p = await selectedContact(companyId), t = await thread(companyId);
  const move = await one<{ id: number }>('select id from activity where company_id=$1 and to_status is not null order by id desc limit 1', [companyId]);
  const meeting = await one<any>(`select * from meetings where company_id=$1 and status='booked'`, [companyId]);
  const lastIn = t.findLast((m) => m.direction === 'in');
  const state = isDemo() ? 'simulated' : 'synced';
  let n = 0;
  const once = async (kind: string, summary: string, dedupe: string, fn: () => Promise<string | null>) => {
    if (await one(`select 1 from crm_log where dedupe=$1 and state <> 'failed'`, [dedupe])) return;
    try {
      const ext = isDemo() ? null : await fn();
      await q(`insert into crm_log(company_id,kind,summary,dedupe,state,external_id) values($1,$2,$3,$4,$5,$6) on conflict(dedupe) do update set state=$5, external_id=$6, error=null, at=now()`, [companyId, kind, summary, dedupe, state, ext]);
      n++;
    } catch (e: any) {
      await q(`insert into crm_log(company_id,kind,summary,dedupe,state,error) values($1,$2,$3,$4,'failed',$5) on conflict(dedupe) do update set error=$5, at=now()`, [companyId, kind, summary, dedupe, String(e.message).slice(0, 300)]);
      throw e;
    }
  };
  const known = async (kind: string) => (await one<{ external_id: string }>(`select external_id from crm_log where company_id=$1 and kind=$2 and external_id is not null order by id desc limit 1`, [companyId, kind]))?.external_id ?? null;

  await once('company', `${c.name} set to ${STATUS[c.status]}`, `company:${c.id}:${move?.id}`, async () => hs.upsertCompany(await known('company'), c.domain, {
    name: c.name, ...(c.description ? { description: c.description } : {}), growth_ops_status: STATUS[c.status], growth_ops_qualification: c.stage2?.summary ?? '',
    growth_ops_last_reply: lastIn?.analysis?.summary ?? '', growth_ops_meeting: meeting ? fmtSlot(meeting.start_at) : '' }));
  if (p?.email) await once('contact', `${p.name}, ${p.title}`, `contact:${c.id}:${p.email}`, async () => {
    const [first, ...rest] = p.name.split(' ');
    const id = await hs.upsertContact(p.email!, { firstname: first, lastname: rest.join(' '), jobtitle: p.title, company: c.name });
    const co = await known('company'); if (co) await hs.link('contacts', id, 'companies', co);
    return id;
  });
  const attach = async (type: string, id: string) => { const co = await known('company'), ct = await known('contact'); if (co) await hs.link(type, id, 'companies', co); if (ct) await hs.link(type, id, 'contacts', ct); return id; };
  for (const m of t) await once('email', `${m.direction === 'out' ? `Sent the ${LABEL[m.kind]}` : `They replied: ${m.analysis?.summary ?? 'not read yet'}`}`, `msg:${m.id}`,
    async () => attach('notes', await hs.createNote(`${m.direction === 'out' ? 'Email sent' : 'Reply received'}: ${esc(m.subject)}<br><br>${esc(m.body).replace(/\n/g, '<br>')}`, new Date(m.at))));
  if (meeting) await once('meeting', `Introductory call, ${fmtSlot(meeting.start_at)}`, `meeting:${meeting.id}:${+new Date(meeting.start_at)}`,
    async () => { const was = await known('meeting'); return was ? hs.moveMeeting(was, new Date(meeting.start_at), new Date(meeting.end_at)) : attach('meetings', await hs.createMeeting(`${c.name} and Sprinto: introductory call`, new Date(meeting.start_at), new Date(meeting.end_at))); });
  return `${n} CRM updates`;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
