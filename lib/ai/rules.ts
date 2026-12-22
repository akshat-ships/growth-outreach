/** Built-in rules used in demo mode, so the whole flow runs without an AI key. Simpler than a model by design. */
import type { CompanyRead, Doc, DraftInput, DraftRead, EditRead, NewsHit, PersonRead, ReplyInput, ReplyRead, SiteRead, StepInput, StepRead } from './index';
import type { Item } from '../connectors/sources';
import { parts, sentences, words } from '../rules/email';
import { ist } from '../rules/slots';

const CONSUMER = /\b(consumer|shoppers|grocery|game|meal|dating|d2c)\b/i;
const SOFTWARE = /\b(platform|software|saas|api|tool|automation|workspace)\b/i;
const b2b = (t: string): 'yes' | 'no' | 'unclear' => (CONSUMER.test(t) ? 'no' : SOFTWARE.test(t) ? 'yes' : 'unclear');

export function extractNews(items: Item[]): NewsHit[] {
  return items.flatMap((i, index) => {
    const m = i.title.match(/^(.+?)\s+(?:raises|secures|lands|closes|\| )/i);
    if (!m) return [];
    const cat = `${i.title} ${i.text}`.match(/\b(?:for its|for an?|its)\s+((?:[\w-]+\s+){1,3}(?:platform|software|app|service))/i)?.[1] ?? null;
    return [{ index, company: m[1].trim(), b2b_software: b2b(`${i.title} ${i.text}`), category: cat }];
  });
}
export const classifySite = (text: string): SiteRead => ({ b2b_software: b2b(text), category: text.match(/\b((?:[\w-]+\s+){1,3}(?:platform|software))\b/i)?.[1] ?? null, description: sentences(text.split('\n').slice(1).join(' '))[0]?.slice(0, 200) ?? '' });

type Sig = CompanyRead['evidence'][number]['signal'];
const RULES: [RegExp, Sig, number, string, string][] = [
  [/\b(working towards|in progress|preparing for|underway)\b/i, 'compliance_intent', 3, 'A certification is in progress', 'This is when automating evidence collection saves the most work.'],
  [/\b(vanta|drata|secureframe)\b/i, 'compliance_intent', 2, 'Already uses a compliance tool', 'They may be under contract with a competitor.'],
  [/\b(security questionnaire|security review|sso and audit logs)\b/i, 'enterprise_pressure', 3, 'Buyers run security reviews', 'Security reviews are where a missing certification slows deals.'],
  [/\b(fortune 500|enterprise plan|enterprise customers)\b/i, 'enterprise_pressure', 3, 'Sells to enterprise customers', 'Enterprise procurement usually asks for certifications before signing.'],
  [/\b(mid-market|larger teams)\b/i, 'enterprise_pressure', 1, 'Moving up to larger customers', 'Larger buyers tend to bring security reviews.'],
  [/\b(banks|insurers|hospital|clinical|government|financial institutions)\b/i, 'security_buyers', 3, 'Sells to regulated buyers', 'Regulated buyers ask for proof of security controls.'],
  [/\b(aws|google cloud|azure|kubernetes)\b/i, 'cloud_native', 3, 'Runs in the public cloud', 'Cloud controls map directly onto SOC 2 evidence.'],
  [/\b(open roles|we're hiring|hiring across)\b/i, 'growth', 2, 'Hiring across teams', 'Growth brings bigger customers and their security demands.'],
];
const CERT = /\b(SOC 2(?: Type I{1,2})?|ISO 27001|HIPAA|PCI DSS)\b/;
export function readCompany(docs: Doc[]): CompanyRead {
  const r: CompanyRead = {
    b2b_saas: { value: 'unknown', buyer: null, doc: null, quote: null }, certification: { value: 'unknown', name: null, doc: null, quote: null },
    stage: { funding_stage: null, open_roles: null, enterprise_tier: null, doc: null, quote: null }, headcount: { value: null, doc: null, quote: null }, evidence: [], people: [],
  };
  for (const d of docs) {
    const lines = d.text.split('\n').flatMap(sentences);
    if (d.source === 'Greenhouse') {
      const title = d.text.split('\n')[0], s = sentences(d.text.split('\n').slice(2).join(' ')).find((x) => /(soc 2|iso 27001|complian|audit|security program)/i.test(x));
      if (s && /(security|complian|governance|grc|risk|trust)/i.test(title)) r.evidence.push({ doc: d.id, signal: 'compliance_intent', claim: `Hiring: ${title}`, quote: s, strength: 3, job_title: title, why: 'They are adding people to do work Sprinto automates.' });
      continue;
    }
    for (const s of lines) {
      const p = s.match(/^([A-Z][\w'-]+ [A-Z][\w'-]+), ((?:[A-Z]|Co-)[^.]+?)\.?$/);
      if (p) { r.people.push({ doc: d.id, name: p[1], title: p[2] }); continue; }
      if (r.b2b_saas.value === 'unknown' && /\b(is|makes) (an? )?[\w -]*(platform|software)\b.*\bfor\b/i.test(s)) {
        r.b2b_saas = { value: CONSUMER.test(s) ? 'no' : 'yes', buyer: s.match(/\bfor ([\w -]+?)(?:\.|$)/)?.[1] ?? null, doc: d.id, quote: s };
      }
      const cert = s.match(CERT);
      if (cert && d.source === 'Company website') {
        const v = /\b(underway|in progress|working towards|preparing)\b/i.test(s) ? 'in_progress' : /\b(certified|report is available|type ii report|complete)\b/i.test(s) ? 'certified' : null;
        if (v && r.certification.value !== 'certified') r.certification = { value: v, name: cert[1], doc: d.id, quote: s };
      }
      const team = s.match(/\bteam of (\d+)\b|\b(\d+) (?:people|employees)\b/i);
      if (team) r.headcount = { value: Number(team[1] ?? team[2]), doc: d.id, quote: s };
      if (/\benterprise plan\b/i.test(s)) r.stage = { ...r.stage, enterprise_tier: true, doc: d.id, quote: s };
      const roles = s.match(/\b(\d+) open roles\b/i);
      if (roles) r.stage = { ...r.stage, open_roles: Number(roles[1]), doc: d.id, quote: s };
      if (words(s) >= 4) for (const rule of RULES.filter(([re]) => re.test(s))) r.evidence.push({ doc: d.id, signal: rule[1], strength: rule[2], claim: rule[3], why: rule[4], quote: s, job_title: null });
    }
    if (/\/(security|trust)$/.test(d.url) && r.certification.value === 'unknown') r.certification = { value: 'none', name: null, doc: d.id, quote: null };
  }
  return r;
}

export function readPerson(p: { name: string }, docs: Doc[]): PersonRead {
  const first = p.name.split(' ')[0], out: PersonRead = { role: null, priorities: [], updates: [] };
  for (const d of docs) for (const s of d.text.split('\n').flatMap(sentences)) {
    if (!s.includes(first)) continue;
    if (/\b(said|says|wants|focus|priority|told)\b/i.test(s)) out.priorities.push({ text: s.replace(/^.*?(said|says|told \w+)\s*/i, '').slice(0, 120), quote: s, doc: d.id });
    else if (/\b(joined|spoke|wrote|announced|led|launched)\b/i.test(s)) out.updates.push({ text: s, quote: s, doc: d.id, date: null });
  }
  return out;
}

export function writeIntro(d: DraftInput): DraftRead {
  const c = d.company.name, ev = d.evidence, pick = (s: string) => ev.find((e) => e.signal === s);
  const job = ev.find((e) => e.job_title), intent = pick('compliance_intent'), ent = pick('enterprise_pressure');
  const std = [job, intent].map((e) => e?.quote.match(/\b(SOC 2|ISO 27001|HIPAA)\b/)?.[1]).find(Boolean);
  const pr = d.contact.research?.priorities[0];
  // Past corrections that rewrote the opening around a role or audit tell the rules to lead with that.
  const hookFirst = d.examples.some((x) => /hook|audit|hiring|timed/i.test(x.why));
  const opening = job ? `${c}'s opening for a ${job.job_title}${std ? ` mentions ${std}` : ''}, which usually means the work has outgrown whoever has been doing it on the side.`
    : intent && hookFirst ? `Saw that ${c} is ${/in progress|underway/i.test(intent.quote) ? `in the middle of its ${std ?? 'audit'}` : `preparing for ${std ?? 'an audit'}`}, which is usually when evidence collection becomes a scramble.`
    : intent ? `${c}'s site says: "${intent.quote.replace(/[.]$/, '')}."` : `${c}'s site talks about serving enterprise customers.`;
  const challenge = (pr ? `You've said ${pr.text.replace(/[.]$/, '').replace(/^(her|his|their) /i, 'your ').toLowerCase()}. ` : '')
    + (ent ? 'With enterprise buyers, the security review often decides the close date, and gathering the evidence by hand lands on your team.' : 'Gathering evidence by hand for each audit takes time away from the work you were hired to do.');
  const g = d.examples.find((x) => /(^|\n)hello\b/i.test(x.after ?? '')) ? 'Hello' : 'Hi';
  const short = d.examples.some((x) => /cta|ask|shorter/i.test(x.why));
  return {
    subject: job ? `${job.job_title} at ${c}` : std ? `${std} at ${c}` : `Security reviews at ${c}`,
    greeting: `${g} ${d.contact.name.split(' ')[0]},`, opening, challenge,
    value: 'Sprinto automates that work for SaaS companies, covering SOC 2, ISO 27001 and GDPR.',
    ask: short ? 'Worth a short call?' : 'Would it be useful to compare notes on a 30-minute call next week?',
    evidence_used: [...new Set([job ?? intent ?? ent, ent].filter(Boolean).map((e) => e!.id))],
  };
}

export function describeEdit(before: string, after: string | null, reason: string | null): EditRead {
  if (!after) return { changes: [{ part: 'body', note: 'Rejected the whole draft' }], why: reason || 'Rejected without a reason.' };
  const a = parts(before), b = parts(after), changes: EditRead['changes'] = [];
  const fa = sentences(a.paras[0] ?? '')[0] ?? '', fb = sentences(b.paras[0] ?? '')[0] ?? '';
  if (fa !== fb) changes.push({ part: 'hook', note: `Opening changed to: ${fb.slice(0, 100)}` });
  if (a.cta && b.cta && words(b.cta) < words(a.cta)) changes.push({ part: 'cta', note: `Shortened the ask from ${words(a.cta)} to ${words(b.cta)} words` });
  if (a.greeting.split(' ')[0] !== b.greeting.split(' ')[0]) changes.push({ part: 'tone', note: `Greeting changed to "${b.greeting.split(' ')[0]}"` });
  const why = [changes.some((c) => c.part === 'hook') && /audit|hiring|prepar/i.test(fb) ? 'Swapped a generic opening for a timed hook tied to their audit' : changes.some((c) => c.part === 'hook') ? 'Rewrote the opening' : '',
    changes.some((c) => c.part === 'cta') ? 'kept the ask short' : '', changes.some((c) => c.part === 'tone') ? `greets with "${b.greeting.split(' ')[0]}"` : ''].filter(Boolean).join('; ');
  return { changes, why: why || 'Small wording changes.' };
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function day(t: string, now: Date): Date | null {
  const n = ist(now), base = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
  const m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*/i) ?? t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* (\d{1,2})\b/i);
  if (m) {
    const [dd, mm] = /^\d/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]], mi = MON.indexOf(mm.toLowerCase().slice(0, 3));
    const at = Date.UTC(n.getUTCFullYear(), mi, dd);
    return new Date(at < base ? Date.UTC(n.getUTCFullYear() + 1, mi, dd) : at);
  }
  if (/\btomorrow\b/i.test(t)) return new Date(base + 864e5);
  const i = DAYS.findIndex((x) => new RegExp(`\\b${x}\\b`, 'i').test(t));
  return i < 0 ? null : new Date(base + (((i - n.getUTCDay() + 7) % 7) || 7) * 864e5);
}
function time(t: string): number | null {
  const m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) ?? t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!m) return null;
  let h = +m[1]; if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return h * 60 + +(m[2] ?? 0);
}
export function readReply(i: ReplyInput): ReplyRead {
  const t = i.text.trim(), bare = t.replace(/[^\w\s]/g, '').trim().toLowerCase();
  const r = (intent: ReplyRead['intent'], confidence: number, summary: string, x: Partial<ReplyRead> = {}): ReplyRead =>
    ({ intent, confidence, summary, return_date: null, other_contact: null, slot: null, time: null, timezone_stated: false, questions: [], objection: null, reason: summary, quote: sentences(t)[0] ?? null, doubt: intent !== 'maybe' && /\b(if|unless|depends|but|however)\b/i.test(t) ? 'the reply has a condition in it' : null, ...x });
  if (i.auto || /\b(out of (the )?office|on leave|annual leave|limited access to email)\b/i.test(t)) {
    const d = day(t.split(/\b(?:until|return\w*|back)\b/i).slice(1).join(' ') || '', i.now);
    return r('out_of_office', 0.95, 'Automatic reply, they are away.', { return_date: d?.toISOString().slice(0, 10) ?? null, other_contact: t.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] ?? null });
  }
  if (/\b(unsubscribe|remove me|stop emailing)\b/i.test(t)) return r('unsubscribe', 0.97, 'Asked not to be emailed again.');
  if (/\b(not interested|no thanks|no thank you|we're all set|pass on this)\b/i.test(t) || bare === 'no') return r('not_interested', bare === 'no' ? 0.8 : 0.93, 'Declined.');
  const dy = day(t, i.now), tm = time(t), utc = /\b(utc|gmt)\b/i.test(t), odd = /\b(est|edt|pst|pdt|cet|cest|bst)\b/i.test(t);
  if (i.offered.length && !i.booked) {
    const n = t.match(/\b(first|second|third|option [123])\b/i)?.[1].toLowerCase();
    let slot = n ? { first: 1, second: 2, third: 3 }[n] ?? +n.slice(-1) : null;
    if (!slot && dy && tm !== null) slot = i.offered.findIndex((o) => day(o, i.now)?.getTime() === dy.getTime() && time(o) === tm) + 1 || null;
    if (slot && slot <= i.offered.length) return r('accepts_time', 0.93, `Accepted ${i.offered[slot - 1]}.`, { slot });
    if (/\b(none of (these|those|them)|don't work|doesn't work|can't make)\b/i.test(t) && !(dy && tm !== null)) return r('declines_times', 0.9, 'None of the offered times work.');
  }
  if (dy && tm !== null && !odd) return r('suggests_time', 0.88, `Suggested ${i.booked ? 'moving the call to' : ''} a time of their own.`.replace('  ', ' '), { time: new Date(dy.getTime() + (tm - (utc ? 0 : 330)) * 60000).toISOString(), timezone_stated: utc || /\bist\b/i.test(t) });
  const qs = sentences(t).filter((s) => s.endsWith('?'));
  if (/\b(maybe|not sure|not now|later|next quarter|send (me )?more|what does it cost|how much)\b/i.test(t)) return r('maybe', 0.85, 'Hesitant, not a no.', { questions: qs, objection: sentences(t)[0] ?? null });
  if (qs.length && /\b(do you|does (it|sprinto)|can (you|it|sprinto)|support|integrate|cover)\b/i.test(t)) return r('question', 0.9, 'Asked about the product.', { questions: qs });
  if (/\b(interested|tell me more|happy to (chat|talk)|let's (talk|chat)|sounds (good|interesting|useful)|set up a call|worth a (chat|call))\b/i.test(t) || /^(yes|yep|sure)$/.test(bare)) return r('interested', /^(yes|yep|sure)$/.test(bare) && i.offered.length ? 0.5 : 0.92, /^(yes|yep|sure)$/.test(bare) && i.offered.length ? 'Said yes, but not to which time.' : 'Open to a conversation.');
  return r('unclear', 0.4, 'The meaning is not clear from the thread.');
}

const answerable = (q: string, facts: string[]) => !/\b(price|pricing|cost|how much|discount|hipaa|fedramp|pci|integrat\w*|customers?|case stud\w*)\b/i.test(q)
  && facts.some((f) => ['soc 2', 'iso 27001', 'gdpr', 'compliance', 'certified'].some((w) => q.toLowerCase().includes(w) && f.toLowerCase().includes(w)));
export const suggestReply = (o: { read: ReplyRead }): string => o.read.intent === 'question' ? 'Thanks for asking. I want to give you a proper answer, so let me check and come back to you. Would a short call be easier?'
  : 'That makes sense, and there is no rush. Most teams start looking at this when a customer sends the first security questionnaire. Should I check back in a few weeks, or is there someone better to ask?';
/** The demo agent's policy. A live run asks the model; this follows the same tools and the same rules. */
export function nextStep(i: StepInput): StepRead {
  const done = (tool: string) => i.observations.filter((o) => o.tool === tool), lastOf = (tool: string) => done(tool).at(-1);
  const s = (tool: StepRead['tool'], reason: string, x: Partial<StepRead> = {}): StepRead => ({ tool, reason, start: null, email_kind: null, body: null, times: null, note: null, ...x });
  const sent = lastOf('send_email'), crm = lastOf('update_crm');
  if (sent && crm) return s('done', 'Replied and logged.');
  if (sent || lastOf('book_meeting')?.data?.ok === false) return crm ? s('done', 'Finished.') : s('update_crm', 'Log the outcome', { note: i.read.summary });
  const r = i.read, want = i.state.requested_time as string | null;
  const qs = r.questions.length ? r.questions : r.objection ? [r.objection] : [];
  if (r.questions.some((q) => !answerable(q, i.productFacts))) return s('escalate', 'They asked something the approved facts do not cover.', { note: qs.join(' ') });
  const booked = lastOf('book_meeting');
  if (booked?.data?.ok) return s('send_email', 'Confirm the booked time', { email_kind: 'confirm' });
  const cal = lastOf('check_calendar');
  if ((r.intent === 'accepts_time' || r.intent === 'suggests_time') && want) {
    if (!cal) return s('check_calendar', 'They named a time', { start: want as string });
    if (cal.data?.free) return s('book_meeting', 'Both sides agree and the time is free', { start: cal.data.start });
    if (cal.data?.reason === 'no-calendar-access') return s('escalate', 'The calendar cannot be read');
  }
  const open = lastOf('find_open_times');
  if (!open) return s('find_open_times', 'Offer times for a call', { start: cal && !cal.data?.free ? cal.data.start : null });
  if (!open.data?.times?.length) return s('escalate', 'No open times found');
  const pre = cal && !cal.data?.free ? `Thanks for suggesting that. ${cal.data.why} ` : r.intent === 'declines_times' ? 'No problem, here are some other times. ' : '';
  const pitch = r.intent === 'maybe' || r.intent === 'question'
    ? `${r.questions.length ? `Yes: ${i.productFacts.find((f) => /soc 2|iso/i.test(f)) ?? i.productFacts[0]} ` : ''}Most teams we speak to at your stage find the audit evidence is the slow part, and that's the piece Sprinto takes off your plate. A 30-minute call is the quickest way to see if it fits. `
    : r.intent === 'interested' ? 'Glad to hear it. ' : '';
  return s('send_email', 'Offer times', { email_kind: 'slots', body: `${pre}${pitch}`.trim() || 'Happy to find a time.' });
}

const ANGLES = ['nudge', 'new reason', 'last note'];
export function writeFollowUp(o: { company: string; attempt: number; of: number; evidence: string[] }): string {
  const a = ANGLES[Math.min(o.attempt - 1, 2)];
  if (a === 'nudge') return `Bringing this back to the top of your inbox. Is audit prep something on your plate at ${o.company} right now?`;
  if (a === 'new reason') return `One more thought: ${o.evidence[0] ? `${o.evidence[0].replace(/[.]$/, '')}, which usually means security reviews are coming up in deals.` : 'security reviews tend to arrive with bigger customers.'} Would a 30-minute call next week be useful?`;
  return `I'll leave it here for now. If getting certified becomes a priority at ${o.company}, a short call is all it takes to start. Should I check back next quarter?`;
}
