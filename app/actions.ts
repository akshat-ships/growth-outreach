'use server';
import { after } from 'next/server';
import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { COOKIE, issue, needsSetup, open, same, valid } from '@/lib/auth';
import { isDemo, keys, Permanent } from '@/lib/config';
import { j, one, q } from '@/lib/db';
import { saveSettings, settings } from '@/lib/settings';
import { requireScraper } from '@/lib/connectors/github';
import { drain, retry, startRun, wakeScraper } from '@/lib/orchestrator';
import { approve, discard, draftIntro, draftReply, markSent, re, stopContact } from '@/lib/agents/outreach';
import { addContactByHand, choose } from '@/lib/agents/contact';
import { addManualEvidence } from '@/lib/agents/research';
import { agree, proposeSlots } from '@/lib/agents/scheduling';
import { receive } from '@/lib/agents/reply';
import { company, enqueue, log, resolveReviews, setStatus, thread } from '@/lib/agents/memory';
import { disconnectGoogle } from '@/lib/connectors/google';
import { prepareHubspot } from '@/lib/connectors/hubspot';
import { testAccounts } from '@/lib/doctor';
import { SIGNALS } from '@/lib/rules/stage2';
import { toDomain } from '@/lib/rules/domain';
import { istDay } from '@/lib/rules/slots';

const str = (f: FormData, k: string, max = 20000) => String(f.get(k) ?? '').trim().slice(0, max);
const num = (f: FormData, k: string) => { const n = Number(f.get(k)); if (!Number.isInteger(n) || n < 1) throw new Permanent('That item no longer exists'); return n; };
const int = (f: FormData, k: string, lo: number, hi: number) => { const n = Math.round(Number(f.get(k))); if (!Number.isFinite(n) || n < lo || n > hi) throw new Permanent(`Enter a number from ${lo} to ${hi}`); return n; };

/** Every action checks sign-in itself, reports its result in one line, and sets the agents to work. */
async function run(fn: () => Promise<string | void>) {
  const jar = await cookies();
  if (needsSetup() || !(open() || valid(jar.get(COOKIE)?.value))) redirect('/login');
  let msg: string | void;
  try { msg = await fn(); } catch (e) { msg = `!${(e as Error).message.slice(0, 300)}`; }
  if (msg) jar.set('flash', msg, { path: '/', maxAge: 30, sameSite: 'lax' });
  after(() => drain());
  revalidatePath('/', 'layout');
}

export async function login(f: FormData) {
  if (!keys.password()) redirect('/');
  if (!same(str(f, 'password'), keys.password())) { await new Promise((r) => setTimeout(r, 800)); redirect('/login?wrong=1'); }
  const c = issue();
  (await cookies()).set(COOKIE, c.value, { httpOnly: true, sameSite: 'lax', secure: (await headers()).get('x-forwarded-proto') === 'https', maxAge: c.maxAge, path: '/' });
  redirect('/');
}

export const startDiscovery = async () => run(async () => { requireScraper(); await startRun('manual', istDay()); return `Discovery started${await wakeScraper()}`; });
export const researchSites = async (f: FormData) => run(async () => {
  const raw = str(f, 'sites').split(/[\s,;]+/).filter(Boolean), ok = [...new Set(raw.map(toDomain).filter((d): d is string => !!d))];
  if (!ok.length) throw new Permanent('Enter at least one website, such as acme.com');
  if (ok.length > 25) throw new Permanent('Add up to 25 websites at a time');
  requireScraper();
  await startRun('websites', istDay(), ok);
  const how = await wakeScraper();
  const bad = raw.length - raw.filter(toDomain).length;
  return `Researching ${ok.length} ${ok.length === 1 ? 'company' : 'companies'}${bad ? `. ${bad} entries were not websites` : ''}${how}`;
});
export const rerun = async (f: FormData) => run(async () => { requireScraper(); const id = num(f, 'company'); await enqueue('company.research', { companyId: id }, { companyId: id }); return `Research queued again${await wakeScraper()}`; });
export const retryTasks = async (f: FormData) => run(async () => { const n = await retry(f.get('task') ? [num(f, 'task')] : 'blocked'); return `Retried ${n}${await wakeScraper()}`; });

export const saveDraftAction = async (f: FormData) => run(async () => {
  const id = num(f, 'message'), subject = str(f, 'subject', 300), body = str(f, 'body').replace(/\r\n/g, '\n');
  if (f.get('do') === 'discard') { await discard(id); return 'Draft discarded'; }
  if (f.get('do') === 'save') {
    const r = await q(`update messages set subject=$2, body=$3 where id=$1 and status='draft' returning id`, [id, subject, body]);
    if (!r.length) throw new Permanent('This email is no longer a draft');
    return 'Changes saved. Not sent yet';
  }
  await approve(id, subject, body);
  return isDemo() ? 'Approved. Sending is simulated in demo mode' : 'Approved and on its way';
});
export const rewrite = async (f: FormData) => run(async () => { await draftIntro(num(f, 'company')); return 'New draft ready'; });
export const writeReply = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), text = str(f, 'text');
  if (!text) throw new Permanent('Write something first');
  if ((await company(id)).suppressed) throw new Permanent('They asked not to be contacted');
  await draftReply(id, text, 'reply', `hand:${id}:${Date.now()}`, { byHand: true });
  await resolveReviews(id, ['question', 'ambiguous', 'booked_reply', 'alt_contact'], 'You wrote a reply');
  if ((await company(id)).status === 'needs_review') await setStatus(id, 'replied', 'You are answering', 'You', 'person');
  return 'Reply added to drafts. Approve it there to send';
});
export const confirmSent = async (f: FormData) => run(async () => {
  const id = num(f, 'message'), c = num(f, 'company');
  if (f.get('went') === 'yes') await markSent(id, { id: null, threadId: null });
  else await q(`update messages set status='draft', approved_hash=null where id=$1 and status='send_unknown'`, [id]);
  await resolveReviews(c, ['send_unknown'], f.get('went') === 'yes' ? 'It was sent' : 'It was not sent');
  return f.get('went') === 'yes' ? 'Marked as sent' : 'Back in drafts, ready to approve again';
});

export const decide = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), what = str(f, 'do'), c = await company(id);
  switch (what) {
    case 'qualify': await setStatus(id, 'icp_qualified', 'You approved it as a fit', 'You', 'person'); await resolveReviews(id, ['qualification'], 'Approved as a fit'); await enqueue('contact.find', { companyId: id }, { companyId: id }); return `${c.name} approved. Finding the right contact`;
    case 'not_fit': await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]); await setStatus(id, 'not_a_fit', 'You marked it as not a fit', 'You', 'person'); await resolveReviews(id, null, 'Not a fit'); return `${c.name} marked as not a fit`;
    case 'interested': await q('update companies set suppressed=false where id=$1', [id]); await setStatus(id, 'interested', 'You read the reply as interested', 'You', 'person'); await resolveReviews(id, null, 'Read as interested'); await enqueue('schedule.propose', { companyId: id }, { companyId: id }); return 'Finding open times';
    case 'declined': await stopContact(id, 'You read the reply as a no', 'You', 'person'); return 'Closed. No more emails will be sent';
    case 'other_times': await q(`update messages set status='discarded' where company_id=$1 and status='draft'`, [id]); await resolveReviews(id, ['meeting_time', 'ambiguous'], 'Offering other times'); { const last = (await one(`select offered from meetings where company_id=$1 and status='proposing'`, [id]))?.offered?.at(-1); await proposeSlots(id, { note: 'Thanks for getting back to me.', near: last ? new Date(+new Date(last) + 864e5) : undefined }); } return 'New times are in drafts';
    case 'dismiss': await q(`update reviews set resolved_at=now(), resolution='Dismissed' where id=$1`, [num(f, 'review')]); return 'Dismissed';
    default: throw new Permanent('Unknown choice');
  }
});
export const acceptTime = async (f: FormData) => run(async () => {
  const id = num(f, 'company'), r = await one(`select payload from reviews where company_id=$1 and kind='meeting_time' and resolved_at is null`, [id]);
  if (!r) throw new Permanent('That request was already handled');
  await agree(id, new Date(r.payload.start));
  return 'Accepted. Booking the call';
});
export const cancelMeeting = async (f: FormData) => run(async () => {
  const id = num(f, 'company');
  await q(`update meetings set status='cancelled' where company_id=$1 and status in ('agreed','booked')`, [id]);
  await setStatus(id, 'needs_review', 'You marked the call as cancelled', 'You', 'person');
  await log('Scheduling', 'Call marked as cancelled', { companyId: id, by: 'person' });
  return isDemo() ? 'Call cancelled' : 'Marked as cancelled here. Delete the event in Google Calendar to tell the attendee';
});

export const pickContact = async (f: FormData) => run(async () => { const id = num(f, 'company'); if (await one(`select 1 from messages where company_id=$1 and status='sent'`, [id])) throw new Permanent('An email already went to the current contact'); return choose(id, num(f, 'contact'), null, 'person'); });
export const addContact = async (f: FormData) => run(async () => {
  const p = { name: str(f, 'name', 80), title: str(f, 'title', 120), email: str(f, 'email', 200).toLowerCase() };
  if (!p.name || !p.title || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(p.email)) throw new Permanent('Enter a name, job title and valid email');
  await addContactByHand(num(f, 'company'), p);
  return `${p.name} is now the contact`;
});
export const addEvidence = async (f: FormData) => run(async () => {
  const signal = str(f, 'signal'), url = str(f, 'url', 1000), claim = str(f, 'claim', 300);
  if (!(SIGNALS as readonly string[]).includes(signal) || !claim) throw new Permanent('Choose a signal and say what you found');
  if (url && !/^https?:\/\//i.test(url)) throw new Permanent('The link must start with http:// or https://');
  await addManualEvidence(num(f, 'company'), { signal, claim, quote: str(f, 'quote', 1500), source: str(f, 'source', 60) || 'You', url: url || null, strength: int(f, 'strength', 1, 3) });
  return 'Evidence added. Scoring again';
});

export const simulateReply = async (f: FormData) => run(async () => {
  if (!isDemo()) throw new Permanent('Only available in demo mode');
  const id = num(f, 'company'), body = str(f, 'body', 4000);
  if (!body) throw new Permanent('Write a reply first');
  if (!(await one(`select 1 from messages where company_id=$1 and status='sent'`, [id]))) throw new Permanent('Approve an email to them first');
  await receive(id, { subject: re((await thread(id))[0]?.subject), body, providerId: `demo-in-${id}-${Date.now()}`, threadId: `demo-${id}`, simulated: true });
  return 'Reply delivered to the demo inbox';
});

export const savePreference = async (f: FormData) => run(async () => {
  const what = str(f, 'do');
  if (what === 'add') {
    const rule = str(f, 'rule', 200), avoid = f.get('type') === 'avoid';
    if (!rule) throw new Permanent('Write the preference first');
    await q(`insert into preferences(key,category,rule,state,origin,value) values($1,$2,$3,'active','manual',$4)`, [`manual:${Date.now()}`, avoid ? 'Phrases to avoid' : 'Tone', avoid ? `Never write "${rule}".` : rule, j(avoid ? { phrase: rule } : {})]);
    return 'Preference added';
  }
  const id = num(f, 'id');
  if (what === 'delete') { await q(`delete from preferences where id=$1 and origin='manual'`, [id]); return 'Preference deleted'; }
  if (what === 'on' || what === 'off') { await q('update preferences set state=$2, updated_at=now() where id=$1', [id, what === 'on' ? 'active' : 'off']); return what === 'on' ? 'Now applied to new drafts' : 'No longer applied'; }
  const words = f.get('max_words') ? int(f, 'max_words', 4, 300) : null;
  await q(`update preferences set rule=$2, value = value || $3, updated_at=now() where id=$1`, [id, str(f, 'rule', 300), j(words ? { max_words: words } : {})]);
  return 'Preference saved';
});

export const saveSettingsAction = async (f: FormData) => run(async () => {
  const days = str(f, 'followUpDays').split(/[\s,]+/).filter(Boolean).map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 60) || days.length > 6) throw new Permanent('Follow-up waits are working days from 1 to 60, up to 6 of them');
  const facts = str(f, 'productFacts').split('\n').map((x) => x.trim()).filter(Boolean);
  await saveSettings({ ...(await settings()), senderName: str(f, 'senderName', 80) || 'Growth Lead', senderTitle: str(f, 'senderTitle', 120), optOut: str(f, 'optOut', 200), followUpDays: days, productFacts: facts,
    gapMinutes: int(f, 'gapMinutes', 15, 240), leadHours: int(f, 'leadHours', 1, 168), shortlistSize: int(f, 'shortlistSize', 1, 50), learnAfter: int(f, 'learnAfter', 1, 20), minScore: int(f, 'minScore', 3, 12), oooDefaultDays: int(f, 'oooDefaultDays', 1, 30) });
  return 'Settings saved';
});
export const googleOff = async () => run(async () => { await disconnectGoogle(); return 'Google disconnected'; });
export const hubspotFields = async () => run(async () => { if (!keys.hubspot()) throw new Permanent('Add HUBSPOT_TOKEN first'); await prepareHubspot(); return 'Fields added to HubSpot'; });
export const checkAccounts = async () => run(async () => { const r = await testAccounts(), bad = r.filter((x) => !x.ok).length; return bad ? `!${bad} of ${r.length} checks did not pass` : 'Every account works'; });
