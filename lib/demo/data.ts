/** Fictional companies for demo mode. Every name, person and address here is invented; .example domains never resolve. */
import type { Item, Job } from '../connectors/sources';
import type { Page } from '../connectors/http';
import type { HunterPerson } from '../connectors/hunter';

type Firm = {
  domain: string; pages: Record<string, string>; jobs?: [string, string][]; g2?: string;
  people?: [string, string, string | null, string?, number?][]; down?: boolean;
  /** Public pages about people (talks, posts, press), for contact research. */
  press?: [string, string][];
};
// Each company shows one rule: who qualifies, who is dropped and why, small teams, unreachable sites, missing emails.
export const FIRMS: Record<string, Firm> = {
  Harborlane: { domain: 'harborlane.example', pages: {
    '/': 'Harborlane | Vendor payments platform\nHarborlane is a vendor payments platform for finance teams.\nTrusted by enterprise customers in logistics and retail, and by two large banks.\nPay, reconcile and report in one place, running on AWS.',
    '/security': 'Security at Harborlane\nOur SOC 2 Type II audit is underway and expected to finish this spring.\nEvery enterprise deal starts with a security questionnaire, and we answer each one.',
    '/about': 'About Harborlane\nMeera Kulkarni, Head of Compliance.\nTobias Renn, CTO.\nAnnika Voss, CEO & Co-founder.\nWe are a team of 140 across Pune and Berlin.' },
    jobs: [['Security Compliance Manager', 'You will own our SOC 2 and ISO 27001 audits and collect evidence across engineering. You report to the Head of Compliance.'], ['Office Coordinator', 'Keep our Pune office running smoothly and greet visitors.']],
    g2: 'Harborlane Reviews. Accounts payable software. Reviewers are mostly in mid-market companies.',
    people: [['Meera Kulkarni', 'Head of Compliance', 'meera.kulkarni@harborlane.example', 'valid', 96], ['Tobias Renn', 'CTO', 'tobias@harborlane.example', 'valid', 94]],
    press: [['https://demo.example/fintech-podcast/ep-41', 'Fintech Ops Podcast, episode 41\nMeera Kulkarni said her priority this year is cutting the time security reviews add to enterprise deals.']] },
  Quillstead: { domain: 'quillstead.example', pages: {
    '/': 'Quillstead | Contract review software\nQuillstead is contract review software for in-house legal teams.\nOur enterprise plan adds SSO and audit logs for global insurers.',
    '/trust': 'Trust\nWe are preparing for ISO 27001 certification and follow GDPR for all customer data.\nSend your security questionnaire to our trust desk.',
    '/about': 'About us\nDaniel Osei, Chief Compliance Officer.\nPriit Tamm, CEO.\nWe are a team of 85.' },
    jobs: [['GRC Lead', 'Build our compliance program, prepare for ISO 27001 and answer customer security questionnaires.']],
    people: [['Daniel Osei', 'Chief Compliance Officer', 'daniel.osei@quillstead.example', 'valid', 91]] },
  Fernwick: { domain: 'fernwick.example', pages: {
    '/': 'Fernwick | Clinical scheduling platform\nFernwick is a clinical scheduling platform for hospital groups.\nEnterprise customers run staffing for 40 sites on one calendar.\nWe are a team of 35.',
    '/security': 'Security\nFernwick supports HIPAA requirements and we are working towards SOC 2.\nWe run on Google Cloud in two regions.',
    '/team': 'Team\nRhea Dsouza, Head of Security.\nMarcus Lindqvist, Co-founder & CTO.\nIvy Chen, CEO.\nWe are a team of 35.' },
    jobs: [['Senior Security Engineer', 'Lead our security program and get us through our first SOC 2 audit.']],
    people: [['Rhea Dsouza', 'Head of Security', 'rhea@fernwick.example', 'valid', 93], ['Marcus Lindqvist', 'Co-founder & CTO', 'marcus@fernwick.example', 'valid', 88]] },
  Tallybrook: { domain: 'tallybrook.example', pages: {
    '/': 'Tallybrook | Revenue forecasting platform\nTallybrook is a revenue forecasting platform for SaaS finance teams.\nUsed by two Fortune 500 finance teams.',
    '/security': 'Security\nTallybrook is SOC 2 Type II certified and our report is available on request.',
    '/about': 'Company\nGrace Adeyemi, CEO.' },
    people: [['Grace Adeyemi', 'CEO', 'grace@tallybrook.example', 'valid', 90]] },
  Oakmarrow: { domain: 'oakmarrow.example', pages: {
    '/': 'Oakmarrow | Developer analytics software\nOakmarrow is developer analytics software for engineering leaders.\nOur enterprise plan covers larger teams.',
    '/trust': 'Trust center\nOur SOC 2 Type II report is available through our Vanta trust center.',
    '/about': 'About\nPetra Novak, Head of Security.\nOwen Blythe, CTO.' },
    people: [['Petra Novak', 'Head of Security', 'petra@oakmarrow.example', 'valid', 92]] },
  Copperline: { domain: 'copperline.example', pages: {
    '/': 'Copperline | Field service software\nCopperline is field service software for plumbing and heating firms.\nBook jobs and send invoices from a phone.',
    '/about': 'About\nSam Whitlock, CEO.\nWe are a team of 30 in Leeds.' }, jobs: [['Customer Success Associate', 'Help plumbing firms set up their first schedule.']],
    g2: 'Copperline Reviews. Field service management software. Most reviewers work in small businesses.' },
  Saltmere: { domain: 'saltmere.example', pages: {
    '/': 'Saltmere | Inventory planning platform\nSaltmere is an inventory planning platform for restaurants.\nPlan orders in minutes.', '/about': 'About\nNoor Aziz, CEO.' }, g2: 'Saltmere Reviews. Restaurant inventory software.' },
  Bramblecast: { domain: 'bramblecast.example', down: true, pages: {} },
  Wrenfield: { domain: 'wrenfield.example', pages: {
    '/': 'Wrenfield | Research workspace\nWrenfield is a research workspace software for product teams.\nWe are opening up to mid-market companies this year.',
    '/security': 'Security\nWe encrypt customer data and host everything on AWS.', '/about': 'About\nHugo Martel, CTO.' },
    people: [['Hugo Martel', 'CTO', 'hugo@wrenfield.example', 'valid', 89]] },
  Larkspur: { domain: 'larkspur.example', pages: {
    '/': 'Larkspur | Claims automation platform\nLarkspur is a claims automation platform for insurers.\nOur enterprise customers process two million claims a year.',
    '/security': 'Security and compliance\nWe are preparing for SOC 2 and ISO 27001 at the same time.\nOur platform runs on Azure.',
    '/about': 'Leadership\nElena Popescu, VP of Security.\nAisha Rahman, CEO.' },
    jobs: [['Compliance Operations Lead', 'Run evidence collection for SOC 2 and ISO 27001 across product and IT.']] },
  Vellichor: { domain: 'vellichor.example', pages: {
    '/': 'Vellichor | Procurement workflow platform\nVellichor is a procurement workflow platform for large banks.\nEnterprise customers sign in with SSO and audit logs.', '/security': 'Security\nWe are preparing for SOC 2 this quarter.\nThe platform runs on AWS.', '/about': 'About\nKofi Mensah, CTO.' },
    jobs: [['Information Security Manager', 'Own the security program, audit preparation and SOC 2.']], people: [['Kofi Mensah', 'CTO', 'kofi@vellichor.example', 'valid', 90]] },
};
/** Not in the news feed. Paste these into "Research websites" to try that path. */
export const DEMO_EXTRA = ['vellichor.example'];

const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
const I = (source: Item['source'], title: string, text: string, d: number, slug: string): Item => ({ source, title, text, published: ago(d), url: `https://demo.example/${source.toLowerCase().replace(/\W/g, '')}/${slug}` });
export const demoItems = (): Item[] => [
  I('TechCrunch', 'Harborlane raises $28M Series B for its vendor payments platform', 'The Pune and Berlin company says the Series B will fund a push into enterprise accounts.', 1, 'harborlane'),
  I('Google News', 'Harborlane raises $28M to expand vendor payments', 'Series B round for the payments platform.', 1, 'harborlane'),
  I('TechCrunch', 'Quillstead raises $19M Series A for its contract review software', 'The Series A lets the legal software company double its team.', 2, 'quillstead'),
  I('Dealroom', 'Fernwick raises €24M Series B', 'Series B for a clinical scheduling platform used by hospital groups.', 3, 'fernwick'),
  I('Google News', 'Tallybrook raises $41M Series C', 'Series C for a revenue forecasting platform.', 2, 'tallybrook'),
  I('Dealroom', 'Larkspur raises $33M Series B', 'Series B for a claims automation platform for insurers.', 1, 'larkspur'),
  I('TechCrunch', 'Oakmarrow raises $22M Series B for its developer analytics software', 'Series B led by existing investors.', 4, 'oakmarrow'),
  I('Google News', 'Copperline raises £9M Series A', 'Series A for a field service software company.', 3, 'copperline'),
  I('Dealroom', 'Saltmere raises $12M Series A', 'Series A for an inventory planning platform.', 5, 'saltmere'),
  I('Google News', 'Bramblecast raises $15M Series A', 'Series A for a podcast hosting platform for brands.', 4, 'bramblecast'),
  I('TechCrunch', 'Wrenfield raises $11M Series A for its research workspace', 'Series A for the product research tool.', 6, 'wrenfield'),
  I('TechCrunch', 'Pogocart raises $30M Series B for its grocery delivery app', 'Series B for the consumer service.', 1, 'pogocart'),
  I('Google News', 'Mistwood raises $3M seed for its scheduling software', 'A seed round for the young company.', 2, 'mistwood'),
  I('Dealroom', 'Grandpike raises $120M Series E', 'Series E for the data platform.', 2, 'grandpike'),
  I('Google News', 'Ivorytide raises $14M for its billing platform', 'The round was led by new investors.', 3, 'ivorytide'),
];

const firmBy = (domain: string) => Object.entries(FIRMS).find(([, f]) => f.domain === domain);
export const demoDomain = (name: string) => FIRMS[name]?.domain ?? null;
export const demoName = (domain: string) => firmBy(domain)?.[0] ?? null;
/** One demo page, or an error like a real site gives. */
export function demoPage(url: string): Page {
  const u = new URL(url), f = firmBy(u.hostname)?.[1];
  if (!f) throw new Error(`${u.hostname} is not in the demo data. Try ${DEMO_EXTRA[0]}, or switch to live mode for real companies`);
  if (f.down) throw new Error(`${u.hostname} did not respond`);
  const path = u.pathname.replace(/\/$/, '') || '/', text = f.pages[path];
  if (!text) throw new Error(`${u.hostname} returned 404`);
  return { url: `https://${u.hostname}${path === '/' ? '' : path}`, title: text.split('\n')[0], text, links: Object.keys(f.pages).filter((p) => p !== '/').map((p) => ({ href: `https://${u.hostname}${p}`, text: p.slice(1) })) };
}
export const demoPress = (name: string) => Object.values(FIRMS).flatMap((f) => f.press ?? []).filter(([, t]) => t.includes(name)).map(([url, text]) => ({ url, text }));
export function demoJobs(domain: string): { url: string; jobs: Job[] } | null {
  const f = firmBy(domain)?.[1];
  return f?.jobs ? { url: `https://demo.example/greenhouse/${domain}`, jobs: f.jobs.map(([title, text], i) => ({ title, text, location: 'Remote', updated: ago(6 + i), url: `https://demo.example/greenhouse/${domain}/${i + 1}` })) } : null;
}
export const demoG2 = (domain: string) => firmBy(domain)?.[1].g2 ?? null;
export const demoHunter = (domain: string): HunterPerson[] => (firmBy(domain)?.[1].people ?? []).filter((p) => p[2]).map(([name, title, email, status, score]) => ({ name, title, email: email!, status: status!, score: score!, provenance: 'found' }));
/** A few fixed engagements each week so the demo calendar has something to work around. */
export function demoBusy(from: Date, to: Date) {
  const out: { start: Date; end: Date }[] = [];
  for (let t = Math.floor(from.getTime() / 864e5) * 864e5; t < to.getTime(); t += 864e5) {
    const at = (h: number, m: number) => new Date(t + (h * 60 + m - 330) * 60000);
    const w = new Date(t).getUTCDay();
    if (w === 1) out.push({ start: at(10, 0), end: at(12, 0) });
    if (w === 3) out.push({ start: at(15, 0), end: at(16, 30) });
    if (w === 5) out.push({ start: at(11, 0), end: at(13, 0) });
  }
  return out;
}
