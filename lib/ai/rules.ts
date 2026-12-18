/** Built-in rules used in demo mode, so the whole flow runs without an AI key. Simpler than a model by design. */
import type { Doc, DraftInput, DraftRead, NewsHit, ReplyInput, ReplyRead, ResearchRead, SiteRead } from './index';
import type { Item } from '../connectors/sources';
import { sentences, words } from '../rules/email';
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

type Rule = [RegExp, 'security' | 'compliance' | 'enterprise', 1 | 2 | 3, string, string];
const RULES: Rule[] = [
  [/\b(vanta|drata|secureframe)\b/i, 'compliance', 2, 'Already uses a compliance tool', 'They may be under contract with a competitor.'],
  [/\b(working towards|in progress|preparing for|underway)\b/i, 'compliance', 3, 'A certification is in progress', 'This is the point where automating evidence collection saves the most work.'],
  [/\b(soc 2|iso 27001|hipaa)\b/i, 'compliance', 2, 'Names a security standard', 'Standards they mention publicly are ones their buyers ask about.'],
  [/\bgdpr\b/i, 'compliance', 1, 'Mentions GDPR', 'A baseline privacy duty.'],
  [/\b(security questionnaire|security review|security team|vulnerability|penetration test|responsible disclosure)\b/i, 'security', 2, 'Describes security work in public', 'Security is visible enough that customers ask about it.'],
  [/\b(fortune 500|enterprise plan|enterprise customers|large banks|sso and audit logs|global insurers)\b/i, 'enterprise', 3, 'Sells to enterprise customers', 'Enterprise procurement usually asks for certifications before signing.'],
  [/\b(mid-market|larger teams)\b/i, 'enterprise', 1, 'Moving up from small customers', 'Larger buyers tend to bring security reviews.'],
];
export function extractEvidence(docs: Doc[]): ResearchRead {
  const evidence: ResearchRead['evidence'] = [], people: ResearchRead['people'] = [];
  for (const d of docs) {
    if (d.source === 'Greenhouse' || d.source === 'Wellfound' || d.source === 'Indeed') {
      const title = d.text.split('\n')[0];
      const s = sentences(d.text.split('\n').slice(2).join(' ')).find((x) => /(soc 2|iso 27001|complian|audit|security program|enterprise)/i.test(x));
      if (s && /(security|complian|governance|risk|enterprise|trust)/i.test(title + s)) {
        const core = /(security|complian|governance|risk|trust)/i.test(title);
        evidence.push({ doc: d.id, signal: 'hiring', claim: `Hiring: ${title}`, quote: s, strength: core ? '3' : '2', job_title: title, why: core ? 'They are adding people to carry work Sprinto automates.' : 'The role deals with requirements that certifications answer.' });
      }
      continue;
    }
    for (const s of d.text.split('\n').flatMap(sentences)) {
      const p = s.match(/^([A-Z][\w'-]+ [A-Z][\w'-]+), ((?:[A-Z]|Co-)[^.]+?)\.?$/);
      if (p) { people.push({ doc: d.id, name: p[1], title: p[2] }); continue; }
      const r = RULES.find(([re]) => re.test(s));
      if (r && words(s) >= 3) evidence.push({ doc: d.id, signal: r[1], strength: String(r[2]) as '1', claim: r[3], why: r[4], quote: s, job_title: null });
    }
  }
  return { evidence, people };
}

export function writeIntro(d: DraftInput): DraftRead {
  const c = d.company.name, job = d.evidence.find((e) => e.job_title), comp = d.evidence.find((e) => e.signal === 'compliance'), ent = d.evidence.find((e) => e.signal === 'enterprise'), sec = d.evidence.find((e) => e.signal === 'security');
  const std = [job, comp].map((e) => e?.quote.match(/\b(SOC 2|ISO 27001|HIPAA|GDPR)\b/)?.[1]).find(Boolean);
  const used = [job ?? comp ?? ent ?? sec, ent].filter((x): x is NonNullable<typeof x> => !!x);
  const opening = job ? `${c}'s opening for a ${job.job_title}${std ? ` mentions ${std}` : ''}, which usually means the work has outgrown whoever has been doing it on the side.`
    : comp ? `${c}'s site says: "${comp.quote.replace(/[.]$/, '')}."` : `${c}'s site talks about serving enterprise customers.`;
  const challenge = ent ? 'When enterprise buyers are involved, the security review often decides the close date, and collecting the evidence by hand lands on your team.'
    : 'Collecting evidence by hand for each audit tends to take time away from the work you were hired to do.';
  const g = d.prefs.find((p) => p.key === 'greeting')?.value?.word ?? 'Hi';
  return {
    subject: job ? `${job.job_title} at ${c}` : std ? `${std} at ${c}` : `Security reviews at ${c}`,
    greeting: `${g} ${d.contact.name.split(' ')[0]},`, opening, challenge,
    value: 'Sprinto automates that work for SaaS companies, covering SOC 2, ISO 27001 and GDPR.',
    ask: ['Would it be useful to compare notes on a 30-minute call next week?', 'Would a 30-minute call next week help?', 'Worth a short call?'].find((x) => words(x) <= d.maxCta) ?? 'Worth a call?',
    evidence_used: [...new Set(used.map((e) => e.id))],
  };
}
export const writeFollowUp = (o: { company: string; attempt: number; last: boolean; offering: string[] }) => o.offering.length
  ? 'Checking whether any of the times I sent would work for you. Would another day suit you better?'
  : o.last ? `One last note on this. If audit work isn't a priority at ${o.company} right now, I'll leave it there. Should I check back next quarter?`
    : `Following up on my note about security and compliance work at ${o.company}. Is this something you're handling at the moment?`;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function day(t: string, now: Date): Date | null {
  const n = ist(now), base = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
  const m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*/i) ?? t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* (\d{1,2})\b/i);
  if (m) {
    const [dd, mm] = /^\d/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]];
    const at = Date.UTC(n.getUTCFullYear(), MON.indexOf(mm.toLowerCase().slice(0, 3)), dd);
    return new Date(at < base ? Date.UTC(n.getUTCFullYear() + 1, MON.indexOf(mm.toLowerCase().slice(0, 3)), dd) : at);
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
  const t = i.text.trim(), r = (intent: ReplyRead['intent'], confidence: number, summary: string, x: Partial<ReplyRead> = {}): ReplyRead =>
    ({ intent, confidence, summary, return_date: null, other_contact: null, slot: null, time: null, timezone_stated: false, question: null, answer: null, fact: null, ...x });
  const bare = t.replace(/[^\w\s]/g, '').trim().toLowerCase();
  if (i.auto || /\b(out of (the )?office|on leave|annual leave|limited access to email)\b/i.test(t)) {
    const d = day(t.split(/\b(?:until|return\w*|back)\b/i).slice(1).join(' ') || '', i.now);
    return r('out_of_office', 0.95, 'Automatic reply, they are away.', { return_date: d?.toISOString().slice(0, 10) ?? null, other_contact: t.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] ?? null });
  }
  if (/\b(unsubscribe|remove me|stop emailing)\b/i.test(t)) return r('unsubscribe', 0.97, 'Asked not to be emailed again.');
  if (/\b(not interested|no thanks|no thank you|not a priority|we're all set|already have a solution|pass on this)\b/i.test(t) || bare === 'no') return r('not_interested', bare === 'no' ? 0.8 : 0.93, 'Declined.');
  const dy = day(t, i.now), tm = time(t), utc = /\b(utc|gmt)\b/i.test(t), odd = /\b(est|edt|pst|pdt|cet|cest|bst)\b/i.test(t);
  if (i.offered.length) {
    const n = t.match(/\b(first|second|third|option [123])\b/i)?.[1].toLowerCase();
    let slot = n ? { first: 1, second: 2, third: 3 }[n] ?? +n.slice(-1) : null;
    if (!slot && dy && tm !== null) slot = i.offered.findIndex((o) => { const w = day(o, i.now); return w?.getTime() === dy.getTime() && time(o) === tm; }) + 1 || null;
    if (slot && slot <= i.offered.length) return r('accepts_time', 0.93, `Accepted ${i.offered[slot - 1]}.`, { slot });
    if (/^(yes|yep|sure|ok|okay|works|sounds good)\b/i.test(bare) && i.offered.length === 1) return r('accepts_time', 0.85, 'Accepted the time offered.', { slot: 1 });
  }
  if (dy && tm !== null && !odd) return r('suggests_time', 0.88, 'Suggested a time of their own.', { time: new Date(dy.getTime() + (tm - (utc ? 0 : 330)) * 60000).toISOString(), timezone_stated: utc || /\bist\b/i.test(t) });
  if (/\?/.test(t) && /\b(do you|does (it|sprinto)|can (you|it|sprinto)|support|integrate|price|pricing|cost)\b/i.test(t)) {
    const question = sentences(t).find((s) => s.endsWith('?')) ?? t;
    const k = i.productFacts.findIndex((f) => ['soc 2', 'iso 27001', 'gdpr'].some((s) => question.toLowerCase().includes(s) && f.toLowerCase().includes(s)) && !/\b(hipaa|pci|fedramp|price|pricing|cost|integrat)/i.test(question));
    return r('product_question', 0.9, 'Asked about the product.', { question, ...(k >= 0 ? { fact: k + 1, answer: i.productFacts[k] } : {}) });
  }
  if (/\b(interested|tell me more|happy to (chat|talk)|let's (talk|chat|do it)|sounds (good|interesting|useful)|set up a call|worth a (chat|call))\b/i.test(t) || (/^(yes|yep|sure)$/.test(bare) && i.lastKind !== 'slots')) return r('interested', /^(yes|yep|sure)$/.test(bare) ? 0.8 : 0.92, 'Open to a conversation.');
  return r('unclear', 0.4, i.offered.length && /^(yes|yep|sure|ok)/.test(bare) ? 'Said yes, but not to which of the times offered.' : 'The meaning is not clear from the thread.');
}
