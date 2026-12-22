import { keys } from '../config';
import { api, HttpError } from './http';

const B = 'https://api.hubapi.com';
const call = (path: string, method = 'GET', body?: unknown, safe?: boolean) =>
  api(B + path, { label: 'HubSpot', method, safe, headers: { authorization: `Bearer ${keys.hubspot()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

export const PROPS = [
  ['growth_ops_status', 'Growth Ops status', 'string', 'text'], ['growth_ops_qualification', 'Growth Ops qualification', 'string', 'textarea'],
  ['growth_ops_last_reply', 'Growth Ops last reply', 'string', 'textarea'], ['growth_ops_meeting', 'Growth Ops meeting time', 'string', 'text'],
] as const;
/** Adds the custom company fields this app writes to. Runs by itself the first time they are missing, or from the CRM sync page. */
export async function prepareHubspot() {
  for (const [name, label, type, fieldType] of PROPS) {
    try { await call('/crm/v3/properties/companies', 'POST', { name, label, type, fieldType, groupName: 'companyinformation' }); }
    catch (e) { if (!(e instanceof HttpError && e.status === 409)) throw e; }
  }
}
export async function upsertCompany(knownId: string | null, domain: string, props: Record<string, string>): Promise<string> {
  const save = async () => {
    let id = knownId;
    if (!id) {
      const f = await call('/crm/v3/objects/companies/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'domain', operator: 'EQ', value: domain }] }], properties: ['domain'], limit: 1 }, true);
      id = f.results?.[0]?.id ?? null;
    }
    if (id) { await call(`/crm/v3/objects/companies/${id}`, 'PATCH', { properties: props }, true); return id; }
    return (await call('/crm/v3/objects/companies', 'POST', { properties: { ...props, domain } })).id as string;
  };
  try { return await save(); } catch (e) {
    if (!(e instanceof HttpError && e.status === 400 && /growth_ops_/.test(e.message))) throw e;
    await prepareHubspot(); // the fields are missing, so add them and carry on
    return save();
  }
}
export async function upsertContact(email: string, props: Record<string, string>): Promise<string> {
  const r = await call('/crm/v3/objects/contacts/batch/upsert', 'POST', { inputs: [{ idProperty: 'email', id: email, properties: { ...props, email } }] }, true);
  return r.results[0].id;
}
export const link = (from: string, fromId: string, to: string, toId: string) =>
  call(`/crm/v4/objects/${from}/${fromId}/associations/default/${to}/${toId}`, 'PUT', undefined, true);
export const createNote = async (body: string, at: Date): Promise<string> =>
  (await call('/crm/v3/objects/notes', 'POST', { properties: { hs_note_body: body, hs_timestamp: at.toISOString() } })).id;
export const createMeeting = async (title: string, start: Date, end: Date): Promise<string> =>
  (await call('/crm/v3/objects/meetings', 'POST', { properties: { hs_timestamp: start.toISOString(), hs_meeting_title: title, hs_meeting_start_time: start.toISOString(), hs_meeting_end_time: end.toISOString(), hs_meeting_outcome: 'SCHEDULED' } })).id;
export const moveMeeting = async (id: string, start: Date, end: Date): Promise<string> =>
  (await call(`/crm/v3/objects/meetings/${id}`, 'PATCH', { properties: { hs_timestamp: start.toISOString(), hs_meeting_start_time: start.toISOString(), hs_meeting_end_time: end.toISOString(), hs_meeting_outcome: 'RESCHEDULED' } }, true)).id;
