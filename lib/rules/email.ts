import { createHash } from 'node:crypto';

export const hashOf = (subject: string, body: string) => createHash('sha256').update(subject + '\n' + body).digest('hex');

export type Parts = { greeting: string; paras: string[]; cta: string };
/** Split an email into the pieces the Growth Lead edits. The signature block starts at the "--" line. */
export function parts(body: string): Parts {
  const main = body.split(/\n--\s*\n/)[0].trim();
  let p = main.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  let greeting = '';
  if (p[0] && /^(hi|hello|hey|dear)\b/i.test(p[0]) && words(p[0]) <= 6) greeting = p.shift()!;
  const last = p.at(-1) ?? '';
  const qs = last.match(/[^.!?]*\?/g);
  const cta = (qs?.at(-1) ?? (p.length > 1 ? last : '')).trim();
  return { greeting, paras: p, cta };
}
export const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export const sentences = (s: string) => s.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["'”’)]*(?=\s|$)|[^.!?]+$/g)?.map((x) => x.trim()) ?? [];

const GENERIC = /\b(hope (this|you)|i came across|i noticed your company|reaching out|quick question|congrat\w*|love what|impressive|in today's|my name is|touching base|i wanted to)\b/i;
export const isGeneric = (s: string) => GENERIC.test(s);
/** Index of the first sentence that mentions the product, or -1. */
export const pitchAt = (b: string) => sentences(parts(b).paras.join(' ')).findIndex((s) => /\bsprinto\b/i.test(s));

export type Check = { ok: boolean; label: string };
export function checkDraft(body: string, o: { maxCta: number; anchors: string[]; avoid: string[]; maxWords: number }): Check[] {
  const p = parts(body), first = sentences(p.paras[0] ?? '')[0] ?? '', at = pitchAt(body);
  const low = body.toLowerCase(), hit = o.avoid.find((a) => low.includes(a.toLowerCase()));
  return [
    { ok: !!first && !isGeneric(first) && o.anchors.some((a) => a && first.toLowerCase().includes(a.toLowerCase())), label: 'Opens with something specific to them' },
    { ok: at === -1 || at >= 2, label: 'Sprinto appears only after their challenge' },
    { ok: !!p.cta && words(p.cta) <= o.maxCta, label: `Closing ask is ${o.maxCta} words or fewer` },
    { ok: words(p.paras.join(' ')) <= o.maxWords, label: `${o.maxWords} words or fewer` },
    { ok: !hit, label: hit ? `Avoids "${hit}"` : 'Avoids the phrases on your avoid list' },
  ];
}

export type Observation = { key: string; category: string; rule: string; scope: 'style' | 'company'; value?: Record<string, unknown>; note: string };
/** What an edit says about how the Growth Lead writes. Company facts are kept apart from style. */
export function observe(before: string, after: string, companyName: string): Observation[] {
  const a = parts(before), b = parts(after), out: Observation[] = [];
  const fa = sentences(a.paras[0] ?? '')[0] ?? '', fb = sentences(b.paras[0] ?? '')[0] ?? '';
  if (fa !== fb) {
    if (isGeneric(fa) && !isGeneric(fb)) out.push({ key: 'specific_opening', category: 'Opening', rule: 'Open with a specific observation about the company, never a generic line.', scope: 'style', note: 'Replaced a generic opening' });
    else if (words(fb) <= words(fa) * 0.75) out.push({ key: 'short_opening', category: 'Opening', rule: 'Keep the opening sentence short.', scope: 'style', value: { max_words: words(fb) }, note: `Cut the opening from ${words(fa)} to ${words(fb)} words` });
    else out.push({ key: `company:${companyName}`, category: 'Company detail', rule: fb, scope: 'company', note: 'Changed a detail about this company' });
  }
  const pa = pitchAt(before), pb = pitchAt(after);
  if (pa >= 0 && (pb > pa || pb === -1)) out.push({ key: 'late_pitch', category: 'Pitch placement', rule: 'Do not mention Sprinto until after the business challenge is set up.', scope: 'style', note: pb === -1 ? 'Removed the product pitch' : 'Moved the product pitch later' });
  if (a.cta && b.cta && words(b.cta) < words(a.cta)) out.push({ key: 'short_cta', category: 'Call to action', rule: 'Keep the closing ask to one short question.', scope: 'style', value: { max_words: words(b.cta) }, note: `Cut the closing ask from ${words(a.cta)} to ${words(b.cta)} words` });
  const wa = words(a.paras.join(' ')), wb = words(b.paras.join(' '));
  if (wb <= wa * 0.8) out.push({ key: 'shorter_email', category: 'Length', rule: 'Keep the whole email short.', scope: 'style', value: { max_words: wb }, note: `Cut the email from ${wa} to ${wb} words` });
  if (a.greeting && b.greeting && a.greeting.split(/\s/)[0].toLowerCase() !== b.greeting.split(/\s/)[0].toLowerCase()) {
    const w = b.greeting.split(/\s/)[0].replace(/\W/g, '');
    out.push({ key: 'greeting', category: 'Tone', rule: `Start with "${w}".`, scope: 'style', value: { word: w }, note: `Changed the greeting to "${w}"` });
  }
  return out;
}

/** Share of words changed, 0 to 1 (word-level edit distance). */
export function changeRatio(a: string, b: string): number {
  const x = a.trim().split(/\s+/), y = b.trim().split(/\s+/);
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let k = 1; k <= y.length; k++) cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (x[i - 1] === y[k - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] / Math.max(x.length, y.length, 1);
}

/** The new text of a reply, without the quoted thread below it. */
export function stripQuoted(t: string): string {
  const lines = t.replace(/\r/g, '').split('\n');
  const cut = lines.findIndex((l, i) => /^\s*>/.test(l) || /^-{2,}\s*(original|forwarded) message/i.test(l) || /^_{10,}$/.test(l)
    || /^on .{5,200}wrote:\s*$/i.test(l) || (/^on .{5,}$/i.test(l) && /wrote:\s*$/i.test(lines[i + 1] ?? '')) || (/^from:\s/i.test(l) && /^(sent|date):\s/i.test(lines[i + 1] ?? '')));
  return (cut >= 0 ? lines.slice(0, cut) : lines).join('\n').trim();
}
