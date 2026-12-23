/** Agent 4, Contact Discovery. Follows the role order, then asks Hunter for the address. Never guesses one. */
import { isDemo, keys, NotConnected } from '../config';
import { readLeaders, readPerson, type Doc } from '../ai';
import { getPage } from '../connectors/http';
import { search, searchOrNone } from '../connectors/sources';
import { norm, quoteIn } from '../rules/domain';
import { j, one, q, tx } from '../db';
import { hunterFind, hunterPeople } from '../connectors/hunter';
import { demoHunter, demoPress } from '../demo/data';
import { matchRole, rankPeople, rationale, RUNGS, SMALL_TEAM } from '../rules/poc';
import type { Facts } from '../rules/stage2';
import { mistake } from './mistakes';
import { company, enqueue, log, resolveReviews, review, setStatus, type Company, type Contact } from './memory';

const addPerson = (companyId: number, p: { name: string; title: string; source: string; url?: string | null; email?: string; status?: string; score?: number | null }) =>
  q(`insert into contacts(company_id,name,title,source,source_url,email,email_status,email_score,email_source) values($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict(company_id, lower(name)) do update set email=coalesce(contacts.email,excluded.email), email_status=coalesce(contacts.email_status,excluded.email_status),
       email_score=coalesce(contacts.email_score,excluded.email_score), email_source=coalesce(contacts.email_source,excluded.email_source)`,
    [companyId, p.name, p.title, p.source, p.url ?? null, p.email ?? null, p.status ?? null, p.score ?? null, p.email ? 'Hunter' : null]);

export async function findContact(companyId: number, runId: number | null): Promise<string> {
  const c = await company(companyId);
  if (!isDemo() && !keys.hunter()) throw new NotConnected('Hunter', 'contact emails cannot be found');
  // Public sources only. No LinkedIn (Session 2): people come from Hunter, the company's own pages, funding news and search.
  const headcount = (c.facts as Facts)?.headcount?.value ?? null;
  const ladder = async () => rankPeople(await q<Contact>('select * from contacts where company_id=$1 order by id', [companyId]), headcount);
  const usable = (p: Contact) => !!p.email && p.email_status !== 'invalid';
  const looked: string[] = [];
  let hunterDown: unknown = null;
  const hunter = async (wide: boolean) => { try { for (const p of await hunterPeople(c.domain, wide)) await addPerson(companyId, { ...p, source: 'Hunter' }); } catch (e) { hunterDown = e; } };
  /** Ask for the address of the best few people who have none, in ladder order. */
  const addresses = async () => {
    for (const p of (await ladder()).slice(0, 4)) {
      if (usable(p)) return;
      if (p.email || hunterDown || asked.has(p.id)) continue;
      asked.add(p.id);
      try { const e = await hunterFind(c.domain, p.name); if (e) await q(`update contacts set email=$2, email_status=$3, email_score=$4, email_source='Hunter' where id=$1`, [p.id, e.email, e.status, e.score]); } catch (e) { hunterDown = e; }
    }
  };
  const asked = new Set<number>(), found = async () => (await ladder()).some(usable);

  if (isDemo()) for (const p of demoHunter(c.domain)) await addPerson(companyId, { ...p, source: 'Hunter' });
  else {
    // Cheapest first. Each wider step runs only while nobody on the ladder has an address.
    await hunter(false); looked.push('Hunter by job title'); await addresses();
    if (!(await found())) { looked.push('team pages, funding news and search'); await namedLeaders(c); await addresses(); }
    if (!(await found()) && !hunterDown) { looked.push('Hunter for anyone senior'); await hunter(true); await addresses(); }
    // Hunter refused or is out of credits: wait for it rather than report that nobody exists. Names found so far are kept.
    if (hunterDown && !(await found())) throw hunterDown;
  }
  const ranked = await ladder(), best = ranked.find(usable) ?? ranked[0];
  await q('update contacts set rank=null, role=null where company_id=$1', [companyId]);
  for (const p of ranked) await q('update contacts set rank=$2, role=$3, rationale=$4 where id=$1', [p.id, p.match.rank, p.match.role, rationale(p, { top: ranked[0], headcount }) + (p.id === best!.id && p.id !== ranked[0].id ? ' No usable email was found for them.' : '')]);
  if (!ranked.length) {
    const small = headcount != null && headcount < SMALL_TEAM;
    await setStatus(companyId, 'contact_unavailable', small ? `A team of about ${headcount}, but no CTO or founder was found` : 'Nobody on the decision-maker ladder was found', 'Contact discovery');
    await review('contact', `No contact found at ${c.name}`, `Nobody was found for: ${(small ? RUNGS.slice(2) : RUNGS).join('; ')}.${looked.length ? ` Looked in ${looked.join(', then ')}.` : ''} The ladder never goes lower than these. Add a person by hand or leave it.`, { companyId });
    await mistake(companyId, 'escalation', `No decision-maker found at ${c.name}`);
    return 'Nobody found';
  }
  return choose(companyId, best!.id, runId);
}

/** Leaders named on the company's own team pages, in the funding story, or in search results. A name counts only if it is written there with its title. */
async function namedLeaders(c: Company) {
  const docs: Doc[] = [];
  const add = (source: string, url: string, text: string, basis: Doc['basis']) => { if (text.trim()) docs.push({ id: docs.length + 1, source, url, text: text.slice(0, 7000), basis }); };
  const read = async (source: string, url: string, about = false) => { try { const p = await getPage(url); if (!about || norm(p.text).includes(norm(c.name))) { add(source, p.url, p.text, 'page'); return true; } } catch { /* try the next place */ } return false; };
  const origin = `https://${c.domain}`, team = /\/(about|team|company|leadership|people|our-story)(-us|-team)?\/?$/i;
  let links: string[] = [];
  try { links = (await getPage(origin)).links.map((l) => l.href).filter((l) => { try { const u = new URL(l); return u.hostname.endsWith(c.domain) && team.test(u.pathname); } catch { return false; } }); } catch { /* fall back to the usual addresses */ }
  let pages = 0;
  for (const u of [...new Set([...links, `${origin}/about`, `${origin}/team`, `${origin}/company`])].slice(0, 5)) if (pages < 2 && (await read('Company website', u))) pages++;
  // Funding stories nearly always quote the founder or CEO.
  const news = await q<{ url: string; title: string; snippet: string | null }>(`select url, title, snippet from company_sources where company_id=$1 and url not like '%news.google.com%' and source <> 'Your list' order by id limit 4`, [c.id]);
  let stories = 0;
  for (const n of news) { add('Funding news', n.url, `${n.title}\n${n.snippet ?? ''}`, 'snippet'); if (stories < 2 && (await read('Funding news', n.url, true))) stories++; }
  for (const h of (await searchOrNone(`"${c.name}" ${c.domain} (founder OR CEO OR CTO OR "head of security") -site:linkedin.com`, 8)).filter((x) => !/linkedin\.com/i.test(x.link) && norm(`${x.title} ${x.snippet}`).includes(norm(c.name)))) add('Search result', h.link, `${h.title}\n${h.snippet}`, 'snippet');
  if (!docs.length) return;
  for (const p of (await readLeaders(c.name, c.domain, docs)).people) {
    const name = p.name.trim(), says = (x: Doc) => norm(x.text).includes(norm(name)) && norm(x.text).includes(norm(p.title));
    const d = docs.find((x) => x.id === p.doc && says(x)) ?? docs.find(says); // the right person cited to the wrong page still counts
    if (!d || !/\s/.test(name) || !matchRole(p.title)) continue;
    await addPerson(c.id, { name, title: p.title.trim().replace(/^./, (x) => x.toUpperCase()), source: d.source, url: d.url });
  }
}

/** Companies that fit but have nobody to write to are looked up again by themselves, a day apart and three times at most. */
export async function lookAgainDaily() {
  if (isDemo() || !keys.hunter()) return;
  for (const c of await q<{ id: number }>(`select id from companies c where status='contact_unavailable' and not suppressed and not exists (select 1 from tasks t where t.company_id=c.id and t.type='contact.find' and (t.status in ('queued','running','blocked') or t.finished_at > now() - interval '20 hours'))
    and (select count(*) from tasks t where t.company_id=c.id and t.type='contact.find') < 3 order by id desc limit 5`)) await enqueue('contact.find', { companyId: c.id }, { companyId: c.id });
}
/** Every company still without a usable contact, looked up again with the current steps. */
export async function lookAgain(): Promise<number> {
  const rows = await q<{ id: number }>(`select id from companies c where (status='contact_unavailable' or (status='icp_qualified' and exists (select 1 from tasks t where t.company_id=c.id and t.type='contact.find' and t.status in ('blocked','failed')))) and not exists (select 1 from messages m where m.company_id=c.id and m.status='sent')`);
  for (const r of rows) await enqueue('contact.find', { companyId: r.id }, { companyId: r.id });
  return rows.length;
}

/** Make one person the contact, find their email, and say plainly when there isn't one. */
export async function choose(companyId: number, contactId: number, runId: number | null = null, by: 'agent' | 'person' = 'agent'): Promise<string> {
  const c = await company(companyId);
  const was = await one<Contact>('select * from contacts where company_id=$1 and selected', [companyId]);
  if (by === 'person' && was && was.id !== contactId) await mistake(companyId, 'wrong_contact', `Changed the contact at ${c.name}`, `The ladder picked ${was.name} (${was.title}).`, { rung: was.rank, from: was.title });
  await tx(async () => {
    await q('update contacts set selected=false where company_id=$1 and selected', [companyId]);
    await q('update contacts set selected=true where id=$1 and company_id=$2', [contactId, companyId]);
    await q(`update messages set status='discarded' where company_id=$1 and kind='intro' and status='draft' and contact_id<>$2`, [companyId, contactId]);
  });
  let p = (await one<Contact>('select * from contacts where id=$1 and company_id=$2', [contactId, companyId]))!;
  if (!p.email && !isDemo() && by === 'person') { // the agent has already asked for everyone on the ladder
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
  await enqueue('contact.research', { companyId }, { companyId, runId });
  return `${p.name}, ${p.title}`;
}

export async function addContactByHand(companyId: number, p: { name: string; title: string; email: string }) {
  const m = matchRole(p.title);
  const r = await one<{ id: number }>(`insert into contacts(company_id,name,title,rank,role,rationale,source,email,email_status,email_source) values($1,$2,$3,$4,$5,'Chosen by you','Added by you',$6,'entered','You')
    on conflict(company_id, lower(name)) do update set title=$3, rank=$4, role=$5, email=$6, email_status='entered', email_score=null, email_source='You' returning id`,
    [companyId, p.name, p.title, m?.rank ?? null, m?.role ?? null, p.email]);
  return choose(companyId, r!.id, null, 'person');
}

/**
 * Research the chosen person before drafting: role, priorities, recent updates (the slide's "Research PoC").
 * Public sources only: the company's own pages and web search, never LinkedIn.
 * Nothing found is a valid result; the draft then says nothing personal.
 */
export async function researchPerson(companyId: number): Promise<string> {
  const c = await company(companyId), p = await one<Contact>('select * from contacts where company_id=$1 and selected', [companyId]);
  if (!p) return 'No contact';
  const docs: Doc[] = [];
  const add = (source: string, url: string, text: string, basis: Doc['basis']) => { if (text.trim()) docs.push({ id: docs.length + 1, source, url, text: text.slice(0, 5000), basis }); };
  if (isDemo()) for (const d of demoPress(p.name)) add('Public page', d.url, d.text, 'page');
  else if (keys.serper()) {
    const hits = (await searchOrNone(`"${p.name}" "${c.name}" (interview OR podcast OR talk OR blog OR announced) -site:linkedin.com`, 6))
      .filter((h) => !/linkedin\.com/i.test(h.link) && norm(h.title + ' ' + h.snippet).includes(norm(p.name.split(' ').at(-1)!)));
    for (const h of hits.slice(0, 4)) {
      add('Search result', h.link, `${h.title}\n${h.snippet}`, 'snippet');
      try { const pg = await getPage(h.link); if (norm(pg.text).includes(norm(p.name))) add('Public page', pg.url, pg.text, 'page'); } catch { /* the snippet is enough */ }
    }
  }
  const r = docs.length ? await readPerson({ name: p.name, title: p.title, company: c.name }, docs) : { role: null, priorities: [], updates: [] };
  const ok = <T extends { quote: string; doc: number }>(x: T) => { const d = docs.find((y) => y.id === x.doc); return d && quoteIn(x.quote, d.text) ? { ...x, url: d.url } : null; };
  const research = { role: r.role, priorities: r.priorities.map(ok).filter(Boolean), updates: r.updates.map(ok).filter(Boolean), sources: docs.length, at: new Date().toISOString() };
  await q('update contacts set research=$2 where id=$1', [p.id, j(research)]);
  const n = research.priorities.length + research.updates.length;
  await log('Contact discovery', n ? `Found ${n} public ${n === 1 ? 'note' : 'notes'} about ${p.name}` : `Nothing public found about ${p.name}, so the email will not get personal`, { companyId });
  await enqueue('outreach.draft', { companyId }, { companyId });
  return `${n} notes`;
}
