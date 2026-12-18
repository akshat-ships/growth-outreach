/** Everything the agents ask a model to judge. Demo mode answers the same questions with built-in rules. */
import { z } from 'zod';
import { usesModel, isDemo } from '../config';
import { ask, fence } from './model';
import * as rules from './rules';
import type { Item } from '../connectors/sources';

const useRules = () => isDemo() && !usesModel();
const B2B = z.enum(['yes', 'no', 'unclear']);

const News = z.object({ companies: z.array(z.object({ index: z.number(), company: z.string(), b2b_software: B2B, category: z.string().nullable() })) });
export type NewsHit = z.infer<typeof News>['companies'][number];
export async function extractNews(items: Item[]): Promise<NewsHit[]> {
  if (useRules()) return rules.extractNews(items);
  const out: NewsHit[] = [];
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25);
    const r = await ask(News, `You read funding news. For each item about one specific company raising money, return the item index, the company name exactly as written in the item, whether it sells software to businesses (yes, no, or unclear when the item doesn't say), and a 2 to 5 word category or null. Skip investors, funds, round-ups, and items that aren't about a raise. Never add a company that isn't named in the item.`,
      batch.map((x, k) => fence('source', `index="${i + k}"`, `${x.title}\n${x.text}`)).join('\n'));
    out.push(...r.companies);
  }
  return out;
}

const Site = z.object({ b2b_software: B2B, category: z.string().nullable(), description: z.string() });
export type SiteRead = z.infer<typeof Site>;
export const classifySite = (name: string, text: string): Promise<SiteRead> => useRules() ? Promise.resolve(rules.classifySite(text)) :
  ask(Site, 'Decide whether this company sells software to businesses, using only its website text. Use "unclear" when the text does not settle it. The category is 2 to 5 words. The description is one plain sentence.', `Company: ${name}\n${fence('source', '', text.slice(0, 8000))}`, 800);

export type Doc = { id: number; source: string; url: string; text: string; basis: 'page' | 'snippet' };
const Research = z.object({
  evidence: z.array(z.object({ doc: z.number(), signal: z.enum(['security', 'compliance', 'enterprise', 'hiring']), claim: z.string(), quote: z.string(), strength: z.enum(['1', '2', '3']), why: z.string(), job_title: z.string().nullable() })),
  people: z.array(z.object({ doc: z.number(), name: z.string(), title: z.string() })),
});
export type ResearchRead = z.infer<typeof Research>;
export const extractEvidence = (name: string, docs: Doc[]): Promise<ResearchRead> => useRules() ? Promise.resolve(rules.extractEvidence(docs)) :
  ask(Research, `You research companies for Sprinto, which sells compliance automation to SaaS companies. Find evidence of four signals:
- security: security policies, a security function, a trust page
- compliance: SOC 2, ISO 27001, GDPR, HIPAA, regulatory duties, auditors, or an existing compliance tool
- enterprise: enterprise plans, enterprise customers, moves up-market
- hiring: open roles in security, compliance, governance or enterprise sales. Judge what the job description says, not just its title. Ignore unrelated roles.
Each quote must be copied word for word from one document, 8 to 40 words. Anything you cannot quote, leave out. Strength: 3 is direct and specific, 2 is clear, 1 is slight. "why" says in one sentence why it matters to Sprinto. "claim" is a short factual statement.
Also list people whose name and current job title at this company are both written in a document.`,
    `Company: ${name}\n${docs.map((d) => fence('source', `id="${d.id}" type="${d.source}"`, d.text)).join('\n')}`, 8000);

export type DraftInput = {
  company: { name: string; description: string | null; category: string | null; stage: string | null };
  contact: { name: string; title: string };
  evidence: { id: number; signal: string; claim: string; quote: string; job_title: string | null; source: string }[];
  prefs: { key: string; rule: string; value: any }[]; examples: string[]; productFacts: string[]; maxCta: number; maxWords: number; fix: string[];
};
const Draft = z.object({ subject: z.string(), greeting: z.string(), opening: z.string(), challenge: z.string(), value: z.string(), ask: z.string(), evidence_used: z.array(z.number()) });
export type DraftRead = z.infer<typeof Draft>;
export const writeIntro = (d: DraftInput): Promise<DraftRead> => useRules() ? Promise.resolve(rules.writeIntro(d)) :
  ask(Draft, `You write first emails for the Growth Lead at Sprinto. The goal is to start a conversation, not to pitch.
- opening: one or two sentences with a specific observation taken from the evidence, naming the company, its product or the role it is hiring for. No compliments, no "I came across", no "hope you're well".
- challenge: one or two sentences linking that observation to a problem someone in this recipient's job would recognise. Do not mention Sprinto yet.
- value: one sentence on how Sprinto relates. State only what is in the approved product facts.
- ask: one question, ${d.maxCta} words or fewer.
- Everything from opening to ask: ${d.maxWords} words or fewer. Plain, warm, professional. Plain text, no links.
State nothing about the company that is not in the evidence, and hedge what you infer. List the evidence ids you used.`,
    `Recipient: ${d.contact.name}, ${d.contact.title}
Company: ${d.company.name}. ${d.company.stage ?? ''} ${d.company.category ?? ''}
Approved product facts:\n${d.productFacts.map((f) => '- ' + f).join('\n')}
Writing preferences:\n${d.prefs.map((p) => '- ' + p.rule).join('\n')}
${d.examples.length ? `Emails the Growth Lead approved, for tone only:\n${d.examples.map((e) => fence('email', '', e)).join('\n')}` : ''}
Evidence:\n${d.evidence.map((e) => fence('source', `id="${e.id}" signal="${e.signal}"`, `${e.claim}\n"${e.quote}"`)).join('\n')}
${d.fix.length ? `Your last draft failed these checks, fix them:\n${d.fix.map((f) => '- ' + f).join('\n')}` : ''}`, 1500);

const Text = z.object({ body: z.string() });
export const writeFollowUp = async (o: { name: string; company: string; thread: string; attempt: number; last: boolean; offering: string[] }): Promise<string> => useRules() ? rules.writeFollowUp(o) :
  (await ask(Text, `Write a follow-up of at most 45 words to an unanswered email, as plain text without greeting or signature. Refer to the earlier note, add no new claims, and end with one short question.${o.last ? ' Say politely that you will leave it there if now is not the time.' : ''}${o.offering.length ? ' They were offered call times; ask whether any of them works or if another time is better.' : ''}`,
    `${o.name} at ${o.company}. Follow-up number ${o.attempt}.\n${fence('thread', '', o.thread)}`, 600)).body;

export const INTENTS = ['interested', 'not_interested', 'unsubscribe', 'out_of_office', 'product_question', 'accepts_time', 'suggests_time', 'unclear'] as const;
const Reply = z.object({
  intent: z.enum(INTENTS), confidence: z.number(), summary: z.string(),
  return_date: z.string().nullable(), other_contact: z.string().nullable(),
  slot: z.number().nullable(), time: z.string().nullable(), timezone_stated: z.boolean(),
  question: z.string().nullable(), answer: z.string().nullable(), fact: z.number().nullable(),
});
export type ReplyRead = z.infer<typeof Reply>;
export type ReplyInput = { text: string; subject: string; auto: boolean; lastKind: string | null; offered: string[]; thread: string; productFacts: string[]; now: Date };
export const readReply = (i: ReplyInput): Promise<ReplyRead> => useRules() ? Promise.resolve(rules.readReply(i)) :
  ask(Reply, `You classify a reply to a sales email. Read it in the context of the thread: a bare "Yes" to "worth a call?" is interested; a bare "Yes" when several times were offered does not say which one, so it is unclear.
- confidence is 0 to 1. Use below 0.7 whenever a careful colleague might read it differently.
- summary: one sentence on what they said.
- out_of_office: give return_date as YYYY-MM-DD if stated, and other_contact if someone else is named.
- accepts_time: slot is the number of the offered time they chose.
- suggests_time: time is ISO 8601 with a UTC offset. If they gave no time zone use +05:30 and set timezone_stated to false. If no exact hour is given, use unclear.
- product_question: copy the question. Answer only if one approved product fact fully answers it, and give that fact's number. Otherwise answer and fact are null.
Unused fields are null.`,
    `Today is ${i.now.toISOString()}.
Offered times:\n${i.offered.map((s, k) => `${k + 1}. ${s}`).join('\n') || 'none'}
Approved product facts:\n${i.productFacts.map((s, k) => `${k + 1}. ${s}`).join('\n')}
${fence('thread', '', i.thread)}
${fence('email', `automatic="${i.auto}"`, `${i.subject}\n\n${i.text}`)}`, 1200);
