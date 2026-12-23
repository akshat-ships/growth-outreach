/** Gmail and Google Calendar over REST, with one stored refresh token. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { keys, NotConnected, Permanent } from '../config';
import { getMeta, setMeta } from '../db';
import { api, HttpError } from './http';
import type { Range } from '../rules/slots';

export const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.freebusy'];
type Stored = { email: string; token: string };
const key = () => { if (!keys.secret()) throw new Permanent('APP_SECRET is not set, so the Google sign-in cannot be stored safely.'); return createHash('sha256').update(keys.secret()).digest(); };
const seal = (t: string) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv); const d = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); };
const unseal = (s: string) => { const b = Buffer.from(s, 'base64'), c = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); c.setAuthTag(b.subarray(12, 28)); return c.update(b.subarray(28), undefined, 'utf8') + c.final('utf8'); };

export const redirectUri = () => `${keys.appUrl()}/api/google/callback`;
export const googleAccount = async () => (await getMeta<Stored | null>('google'))?.email ?? null;
export const disconnectGoogle = () => setMeta('google', null);

async function tokenCall(body: Record<string, string>) {
  return api('https://oauth2.googleapis.com/token', { label: 'Google sign-in', method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: keys.googleId(), client_secret: keys.googleSecret(), ...body }) });
}
export async function finishGoogle(code: string) {
  key();
  const t = await tokenCall({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Permanent('Google did not return a long-lived sign-in. Remove the app at myaccount.google.com/permissions and connect again.');
  const missing = SCOPES.slice(2).filter((s) => !String(t.scope).includes(s));
  if (missing.length) throw new Permanent('Some Google permissions were left unticked. Connect again and allow all of them.');
  const me = await api('https://openidconnect.googleapis.com/v1/userinfo', { label: 'Google', headers: { authorization: `Bearer ${t.access_token}` } });
  await setMeta('google', { email: me.email, token: seal(t.refresh_token) } satisfies Stored);
}

let cached: { token: string; until: number; who: string } | null = null;
async function auth(what: string) {
  const s = await getMeta<Stored | null>('google');
  if (!s) throw new NotConnected('Google', what);
  if (!cached || cached.until < Date.now() || cached.who !== s.token) {
    try {
      const t = await tokenCall({ grant_type: 'refresh_token', refresh_token: unseal(s.token) });
      cached = { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000, who: s.token };
    } catch (e) { if (e instanceof HttpError && e.status === 400) throw new NotConnected('Google', `${what} (the sign-in expired, connect again)`); throw e; }
  }
  return { email: s.email, headers: { authorization: `Bearer ${cached.token}`, 'content-type': 'application/json' } };
}

const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const b64 = (s: string) => `=?UTF-8?B?${Buffer.from(clean(s)).toString('base64')}?=`;
export function mime(m: { from: string; fromName: string; to: string; subject: string; body: string; html?: string | null; inReplyTo?: string | null }) {
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(m.to)) throw new Permanent('The recipient address is not valid');
  return [`From: ${b64(m.fromName)} <${m.from}>`, `To: ${m.to}`, `Subject: ${b64(m.subject)}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${clean(m.inReplyTo)}`, `References: ${clean(m.inReplyTo)}`] : []),
    'MIME-Version: 1.0', ...(m.html ? both(m.body, m.html) : part('plain', m.body))].join('\r\n');
}
const part = (type: 'plain' | 'html', s: string) => [`Content-Type: text/${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', Buffer.from(s).toString('base64').replace(/.{76}/g, '$&\r\n')];
/** Plain text first, HTML second: mail apps show the last version they can. The parts are base64, so they can't contain the boundary. */
function both(text: string, html: string) {
  const b = `=_${randomBytes(12).toString('hex')}`;
  return [`Content-Type: multipart/alternative; boundary="${b}"`, '', `--${b}`, ...part('plain', text), `--${b}`, ...part('html', html), `--${b}--`, ''];
}
export async function gmailReady() { await auth('email cannot be sent'); }
export async function gmailSend(m: { fromName: string; to: string; subject: string; body: string; html?: string | null; threadId?: string | null; inReplyTo?: string | null }) {
  const a = await auth('email cannot be sent');
  const raw = Buffer.from(mime({ ...m, from: a.email })).toString('base64url');
  const r = await api('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { label: 'Gmail', method: 'POST', safe: false, headers: a.headers, body: JSON.stringify({ raw, ...(m.threadId ? { threadId: m.threadId } : {}) }) });
  return { id: r.id as string, threadId: r.threadId as string };
}

const header = (m: any) => (n: string) => m.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value as string | undefined;
const read = (m: any): Incoming => { const hd = header(m); return { id: m.id, from: hd('from') ?? '', subject: hd('subject') ?? '', body: textOf(m.payload) || m.snippet || '', at: new Date(Number(m.internalDate)), rfcId: hd('message-id') ?? null,
  auto: !!hd('x-autoreply') || !!hd('x-autorespond') || /auto-(replied|generated)/i.test(hd('auto-submitted') ?? '') }; };
const isInvite = (p: any): boolean => p?.mimeType === 'text/calendar' || (p?.parts ?? []).some(isInvite);
export type Stray = Incoming & { threadId: string; refs: string[] };
/**
 * Emails from the test inbox that may have started a thread of their own, as bots often do. Only that one address is searched,
 * spam included. Answers to calendar invitations are left out: they aren't replies.
 */
export async function gmailFrom(address: string, skip: (ids: string[]) => Promise<Set<string>>): Promise<Stray[]> {
  const a = await auth('replies cannot be read'), base = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const l = await api(`${base}?${new URLSearchParams({ q: `from:${address} newer_than:3d`, maxResults: '40', includeSpamTrash: 'true' })}`, { label: 'Gmail', headers: a.headers });
  const ids: string[] = (l.messages ?? []).map((m: any) => m.id), known = ids.length ? await skip(ids) : new Set<string>(), out: Stray[] = [];
  for (const id of ids.filter((x) => !known.has(x)).slice(0, 15)) {
    const m = await api(`${base}/${id}?format=full`, { label: 'Gmail', headers: a.headers }), hd = header(m);
    if ((m.labelIds ?? []).some((x: string) => ['SENT', 'DRAFT', 'TRASH'].includes(x)) || isInvite(m.payload)) continue;
    out.push({ ...read(m), threadId: m.threadId, refs: `${hd('in-reply-to') ?? ''} ${hd('references') ?? ''}`.match(/<[^>]+>/g) ?? [] });
  }
  return out.reverse(); // oldest first
}

export type Incoming = { id: string; from: string; subject: string; body: string; at: Date; auto: boolean; rfcId: string | null };
/** Everything other people wrote in one thread. Only threads this app started are ever read. */
export async function gmailThread(threadId: string): Promise<{ incoming: Incoming[]; mine: Incoming[]; lastRfcId: string | null }> {
  const a = await auth('replies cannot be read');
  const t = await api(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=full`, { label: 'Gmail', headers: a.headers });
  const incoming: Incoming[] = [], mine: Incoming[] = []; let lastRfcId: string | null = null;
  for (const m of t.messages ?? []) {
    lastRfcId = header(m)('message-id') ?? lastRfcId;
    if ((m.labelIds ?? []).includes('DRAFT') || isInvite(m.payload)) continue;
    ((m.labelIds ?? []).includes('SENT') ? mine : incoming).push(read(m));
  }
  return { incoming, mine, lastRfcId };
}
function textOf(p: any): string {
  if (!p) return '';
  const dec = (d?: string) => (d ? Buffer.from(d, 'base64url').toString('utf8') : '');
  if (p.mimeType === 'text/plain') return dec(p.body?.data);
  for (const c of p.parts ?? []) { const t = textOf(c); if (t) return t; }
  return p.mimeType === 'text/html' ? dec(p.body?.data).replace(/<(br|\/p|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '';
}

const CAL = 'https://www.googleapis.com/calendar/v3';
export async function calendarBusy(from: Date, to: Date): Promise<Range[]> {
  const a = await auth('calendar availability cannot be checked');
  const r = await api(`${CAL}/freeBusy`, { label: 'Google Calendar', method: 'POST', safe: true, headers: a.headers, body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: 'primary' }] }) });
  const c = r.calendars?.primary;
  if (!c || c.errors?.length) throw new Error('Google Calendar did not return availability');
  return c.busy.map((b: any) => ({ start: new Date(b.start), end: new Date(b.end) }));
}
/** The event id comes from our own meeting, so a retry finds the same event instead of making a second one. */
export async function calendarCreate(e: { id: string; start: Date; end: Date; title: string; description: string; attendee: string }) {
  const a = await auth('the call cannot be booked');
  const body = { id: e.id, summary: e.title, description: e.description, start: { dateTime: e.start.toISOString(), timeZone: 'Asia/Kolkata' }, end: { dateTime: e.end.toISOString(), timeZone: 'Asia/Kolkata' },
    attendees: [{ email: e.attendee }], conferenceData: { createRequest: { requestId: e.id, conferenceSolutionKey: { type: 'hangoutsMeet' } } } };
  const out = (r: any) => ({ id: r.id as string, link: r.htmlLink as string, meet: (r.hangoutLink ?? r.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === 'video')?.uri ?? null) as string | null });
  try {
    return out(await api(`${CAL}/calendars/primary/events?sendUpdates=all&conferenceDataVersion=1`, { label: 'Google Calendar', method: 'POST', safe: false, headers: a.headers, body: JSON.stringify(body) }));
  } catch (x) {
    if (!(x instanceof HttpError && x.status === 409)) throw x;
    // An earlier try did reach Google. Use that event, moved to this time if they have since chosen another.
    const was = await api(`${CAL}/calendars/primary/events/${e.id}`, { label: 'Google Calendar', headers: a.headers });
    return was.start?.dateTime && +new Date(was.start.dateTime) !== +e.start ? calendarMove(e.id, e.start, e.end) : out(was);
  }
}
/** Cancel a booked call. Google tells the attendee. An event already gone counts as cancelled. */
export async function calendarCancel(id: string) {
  const a = await auth('the call cannot be cancelled');
  try { await api(`${CAL}/calendars/primary/events/${id}?sendUpdates=all`, { label: 'Google Calendar', method: 'DELETE', safe: true, headers: a.headers }); }
  catch (e) { if (!(e instanceof HttpError && (e.status === 404 || e.status === 410))) throw e; }
}
/** Move a booked call. Google emails the attendee the new time. Safe to repeat. */
export async function calendarMove(id: string, start: Date, end: Date) {
  const a = await auth('the call cannot be moved');
  const r = await api(`${CAL}/calendars/primary/events/${id}?sendUpdates=all`, { label: 'Google Calendar', method: 'PATCH', safe: true, headers: a.headers,
    body: JSON.stringify({ start: { dateTime: start.toISOString(), timeZone: 'Asia/Kolkata' }, end: { dateTime: end.toISOString(), timeZone: 'Asia/Kolkata' } }) });
  return { id: r.id as string, link: r.htmlLink as string, meet: (r.hangoutLink ?? null) as string | null };
}
