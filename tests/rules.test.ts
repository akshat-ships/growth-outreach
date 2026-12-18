import { describe, expect, it } from 'vitest';
import { toDomain, quoteIn } from '@/lib/rules/domain';
import { stage1, stageInText } from '@/lib/rules/stage1';
import { stage2, type Ev } from '@/lib/rules/stage2';
import { matchRole, rankPeople } from '@/lib/rules/poc';
import { addBusinessDays, checkSlot, findSlots, fmtSlot, ist } from '@/lib/rules/slots';
import { canMove } from '@/lib/rules/status';
import { changeRatio, checkDraft, observe, stripQuoted } from '@/lib/rules/email';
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

describe('stage 2', () => {
  const e = (signal: Ev['signal'], strength: number, basis: Ev['basis'] = 'page', claim = 'x'): Ev => ({ signal, strength, basis, claim, source: 's' });
  it('qualifies on real signals', () => expect(stage2([e('compliance', 3), e('enterprise', 3)], 4).verdict).toBe('fit'));
  it('does not let inferred evidence qualify anyone', () => expect(stage2([e('compliance', 3, 'inferred'), e('security', 3, 'inferred'), e('enterprise', 3), e('hiring', 1)], 4).verdict).not.toBe('fit'));
  it('never calls thin research a bad fit', () => expect(stage2([], 1).verdict).toBe('more_research'));
  it('rejects only with sources read', () => expect(stage2([], 4).verdict).toBe('not_fit'));
  it('sends competitor customers to a person', () => expect(stage2([e('compliance', 3, 'page', 'Uses Vanta'), e('enterprise', 3)], 4)).toMatchObject({ verdict: 'review', competitor: 'Vanta' }));
});

describe('contact hierarchy', () => {
  it.each([['Chief Compliance Officer', 1], ['Head of Risk & Compliance', 2], ['VP of Compliance', 2], ['CISO', 3], ['Chief Information Security Officer', 3], ['Head of Information Security', 4], ['Director of Security', 4], ['Co-founder & CTO', 5], ['CEO and Founder', 6]])('%s', (t, r) => expect(matchRole(t)?.rank).toBe(r));
  it.each(['Compliance Analyst', 'Security Engineer', 'Executive Assistant to the CEO', 'Former CTO', 'Head of Security Sales', 'Compliance Manager', 'Head of Design', 'Chief of Staff to CEO'])('%s is not the role', (t) => expect(matchRole(t)).toBeNull());
  it('prefers compliance over an easier CTO', () => expect(rankPeople([{ name: 'a', title: 'CTO' }, { name: 'b', title: 'Head of Compliance' }, { name: 'c', title: 'CEO' }])[0].name).toBe('b'));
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
  it('learns the three corrections from the brief', () => expect(observe(ai, mine, 'Harborlane').map((o) => o.key)).toEqual(expect.arrayContaining(['specific_opening', 'late_pitch', 'short_cta'])));
  it('keeps company details out of style', () => expect(observe(mine, mine.replace('a compliance manager', 'two compliance managers in Pune'), 'Harborlane')[0].scope).toBe('company'));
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
