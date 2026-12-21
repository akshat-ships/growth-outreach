import { describe, expect, it } from 'vitest';
import { toDomain, quoteIn } from '@/lib/rules/domain';
import { stage1, stageInText } from '@/lib/rules/stage1';
import { stage2, type Ev } from '@/lib/rules/stage2';
import { matchRole, rankPeople } from '@/lib/rules/poc';
import { addBusinessDays, checkSlot, findSlots, fmtSlot, ist } from '@/lib/rules/slots';
import { canMove } from '@/lib/rules/status';
import { changeRatio, checkDraft, stripQuoted } from '@/lib/rules/email';
import { guard } from '@/lib/agents/outreach';
import { parseRss } from '@/lib/connectors/sources';
import { mime } from '@/lib/connectors/google';
import { parsePage } from '@/lib/connectors/http';

const at = (s: string) => new Date(s + '+05:30');

describe('domains', () => {
  it('reduces any address to one domain', () => {
    expect(toDomain('https://www.Acme.com/pricing')).toBe('acme.com');
    expect(toDomain('app.acme.co.uk')).toBe('acme.co.uk');
    for (const bad of ['localhost', '127.0.0.1', 'http://169.254.169.254/', 'not a site', 'x.internal', '']) expect(toDomain(bad)).toBeNull();
  });
  it('finds a quote despite smart punctuation, and rejects an invented one', () => {
    expect(quoteIn("We're SOC 2 ready", 'Hello. We\u2019re  SOC 2\nready now')).toBe(true);
    expect(quoteIn('We are ISO certified', 'We are SOC 2 certified')).toBe(false);
  });
});

describe('stage 1', () => {
  it('needs a stated stage from A to C and B2B software', () => {
    expect(stage1('Series B', true, 'SaaS').outcome).toBe('pass');
    expect(stage1('Series D', true, 'SaaS').outcome).toBe('reject');
    expect(stage1('Series A', false, 'Grocery').outcome).toBe('reject');
    expect(stage1(null, true, 'SaaS').outcome).toBe('hold');
    expect(stage1('Series A', null, null).outcome).toBe('hold');
  });
  it('reads the stage only when written', () => { expect(stageInText('raises $5M series-b')).toBe('Series B'); expect(stageInText('raises $50M')).toBeNull(); });
});

describe('rubric 2: six signals, 100 points', () => {
  const e = (signal: Ev['signal'], strength: number, basis: Ev['basis'] = 'page', claim = 'x'): Ev => ({ signal, strength, basis, claim, source: 's' });
  const b2b = { b2b_saas: { value: 'yes' as const } }, none = { certification: { value: 'none' as const, trust_page_read: true } };
  it('weights the signals 25, 25, 15, 15, 10, 10', () => expect(stage2([e('enterprise_pressure', 3), e('compliance_intent', 3), e('security_buyers', 3), e('cloud_native', 3)], { ...b2b, ...none, funded_months_ago: 3 }, { pagesRead: 2 })).toMatchObject({ total: 100, verdict: 'qualify' }));
  it('qualifies at 70', () => expect(stage2([e('enterprise_pressure', 3), e('compliance_intent', 3)], { ...b2b, ...none }, { pagesRead: 2 })).toMatchObject({ total: 65, verdict: 'review' }));
  it('drops under 40', () => expect(stage2([e('cloud_native', 3)], { ...b2b, ...none }, { pagesRead: 2 })).toMatchObject({ total: 25, verdict: 'drop' }));
  it('stops at once when already certified', () => expect(stage2([e('enterprise_pressure', 3), e('compliance_intent', 3)], { ...b2b, certification: { value: 'certified', name: 'SOC 2 Type II' } }, { pagesRead: 2 })).toMatchObject({ verdict: 'drop', stop: 'certified' }));
  it('stops at once when not B2B', () => expect(stage2([e('enterprise_pressure', 3)], { b2b_saas: { value: 'no' } }, { pagesRead: 2 })).toMatchObject({ verdict: 'drop', stop: 'not_b2b' }));
  it('sends an unknown buyer to a person', () => expect(stage2([e('enterprise_pressure', 3), e('compliance_intent', 3)], { ...none, funded_months_ago: 2 }, { pagesRead: 2 }).verdict).toBe('review'));
  it('treats an unknown certification as a gap, and flags it', () => { const r = stage2([], b2b, { pagesRead: 1 }); expect(r.points.cert_gap).toBe(10); expect(r.flags.join()).toMatch(/treated as not certified/); });
  it('caps second-hand evidence', () => expect(stage2([e('enterprise_pressure', 3, 'snippet'), e('compliance_intent', 3, 'inferred')], b2b, { pagesRead: 1 }).points).toMatchObject({ enterprise_pressure: 17, compliance_intent: 8 }));
  it('never scores an unreadable site', () => expect(stage2([], {}, { pagesRead: 0 }).verdict).toBe('review'));
  it('sends competitor customers to a person', () => expect(stage2([e('enterprise_pressure', 3), e('compliance_intent', 3, 'page', 'Uses Vanta'), e('security_buyers', 3)], { ...b2b, ...none, funded_months_ago: 1 }, { pagesRead: 2 })).toMatchObject({ verdict: 'review', competitor: 'Vanta' }));
});

describe('rubric 3: the decision-maker ladder', () => {
  it.each([['CISO', 1], ['Head of Security', 1], ['Head of Compliance', 1], ['Chief Compliance Officer', 1], ['VP of Compliance', 1], ['Head of IT', 2], ['Director of Infrastructure', 2], ['CTO', 3], ['VP Engineering', 3], ['Co-founder & CTO', 3], ['Founder', 4], ['CEO and Founder', 4]])('%s', (t, r) => expect(matchRole(t)?.rank).toBe(r));
  it.each(['Compliance Analyst', 'Security Engineer', 'Executive Assistant to the CEO', 'Former CTO', 'Head of Security Sales', 'Compliance Manager', 'Head of Design', 'Chief of Staff to CEO', 'Board Member'])('%s is not on the ladder', (t) => expect(matchRole(t)).toBeNull());
  it('prefers the security lead over an easier CTO', () => expect(rankPeople([{ name: 'a', title: 'CTO' }, { name: 'b', title: 'Head of Compliance' }, { name: 'c', title: 'CEO' }])[0].name).toBe('b'));
  it('goes straight to the CTO or founder under 50 people', () => expect(rankPeople([{ name: 'a', title: 'CTO' }, { name: 'b', title: 'Head of Security' }], 35)[0].name).toBe('a'));
});

describe('scheduling', () => {
  const o = { busy: [], calls: [{ start: at('2027-01-05T11:00:00'), end: at('2027-01-05T11:30:00') }], gapMinutes: 30, notBefore: at('2027-01-04T09:00:00') };
  it.each([['2027-01-05T14:00:00', null], ['2027-01-09T11:00:00', 'weekend'], ['2027-01-06T09:45:00', 'hours'], ['2027-01-06T17:30:00', null], ['2027-01-06T17:45:00', 'hours'], ['2027-01-05T11:30:00', 'gap'], ['2027-01-05T10:30:00', 'gap'], ['2027-01-05T12:00:00', null], ['2027-01-05T10:00:00', null], ['2027-01-01T11:00:00', 'past'], ['2027-01-06T11:07:00', 'grid']])('%s', (t, p) => expect(checkSlot(at(t), o)).toBe(p));
  it('offers three valid slots on different days', () => {
    const s = findSlots({ ...o, count: 3 });
    expect(new Set(s.map((x) => ist(x).toISOString().slice(0, 10))).size).toBe(3);
    s.forEach((x) => expect(checkSlot(x, o)).toBeNull());
  });
  it('writes both time zones', () => expect(fmtSlot(at('2027-01-05T15:00:00'))).toBe('Tuesday 5 January, 3:00 PM IST (9:30 AM UTC)'));
  it('skips weekends', () => expect(addBusinessDays(at('2027-01-08T12:00:00'), 1).toISOString()).toBe(at('2027-01-11T10:00:00').toISOString()));
});

describe('status', () => {
  it('cannot skip approval', () => { expect(canMove('contact_identified', 'email_sent')).toBe(false); expect(canMove('discovered', 'meeting_booked')).toBe(false); expect(canMove('meeting_scheduling', 'meeting_booked')).toBe(true); });
});

describe('email', () => {
  const ai = 'Hi Meera,\n\nI hope this finds you well. Sprinto automates compliance.\n\nAudits take time.\n\nWould it be useful to compare notes on a 30-minute call some time next week?\n\n--\nMe';
  const mine = 'Hi Meera,\n\nHarborlane is hiring a compliance manager.\n\nAudits take time. That often slows deals. Sprinto automates compliance.\n\nWorth a short call?\n\n--\nMe';
  it('holds agent emails that break a guardrail', () => { expect(guard('Only 20% of teams', [])).toMatch(/percentage/); expect(guard('A discount', [])).toMatch(/price/); expect(guard('See https://x.com', [])).toMatch(/link/); expect(guard('Happy to find a time.', [])).toBeNull(); expect(guard('Synergy!', ['synergy'])).toMatch(/avoid/); });
  it('checks drafts', () => {
    const o = { maxCta: 14, anchors: ['Harborlane'], avoid: [], maxWords: 110 };
    expect(checkDraft(mine, o).every((c) => c.ok)).toBe(true);
    expect(checkDraft(ai, o).filter((c) => !c.ok).length).toBeGreaterThanOrEqual(2);
  });
  it('measures change', () => { expect(changeRatio('a b c d', 'a b c d')).toBe(0); expect(changeRatio('a b c d', 'a b x d')).toBe(0.25); });
  it('drops quoted text', () => expect(stripQuoted('Yes please\n\nOn Tue, 5 Jan 2027 at 10:00, Me <me@x.com> wrote:\n> old')).toBe('Yes please'));
  it('blocks header injection', () => {
    expect(() => mime({ from: 'a@b.c', fromName: 'A', to: 'x@y.z\r\nBcc: q@q.q', subject: 's', body: 'b' })).toThrow();
    expect(mime({ from: 'a@b.c', fromName: 'A', to: 'x@y.z', subject: 'Hi\r\nBcc: q@q.q', body: 'b' })).not.toMatch(/^Bcc/m);
  });
});

describe('parsers', () => {
  it('reads RSS', () => expect(parseRss('<rss><channel><item><title><![CDATA[Acme raises $5M &amp; more]]></title><link>https://x.com/a</link><description>&lt;p&gt;Series A&lt;/p&gt;</description><pubDate>Fri, 18 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>', 'TechCrunch')[0]).toMatchObject({ url: 'https://x.com/a', text: 'Series A', published: '2026-12-18T08:00:00.000Z' }));
  it('reads pages without scripts', () => { const p = parsePage('<html><head><title>T</title><script>evil()</script></head><body><h1>Hello</h1><a href="/security">Security</a></body></html>', 'https://a.com/'); expect(p.text).not.toContain('evil'); expect(p.links[0].href).toBe('https://a.com/security'); });
});
