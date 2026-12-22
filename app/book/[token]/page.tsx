import type { Metadata } from 'next';
import { one } from '@/lib/db';
import { openTimes } from '@/lib/agents/agent';
import { company, selectedContact } from '@/lib/agents/memory';
import { readToken, timeParam } from '@/lib/booking';
import { recordError } from '@/lib/errors';
import { settings } from '@/lib/settings';
import { Direct } from './direct';
import { Picker } from './picker';

export const metadata: Metadata = { title: { absolute: 'Pick a time' }, description: 'A 30-minute introductory call', robots: { index: false, follow: false } };
export const maxDuration = 60;

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="min-h-screen bg-background px-4 py-8 text-base sm:py-14"><div className="mx-auto w-full max-w-[640px]">{children}</div></main>;
}
const Note = ({ title, children }: { title: string; children: React.ReactNode }) => <Shell><div className="rounded-xl border border-border bg-card p-6 sm:p-8"><h1 className="text-xl font-bold">{title}</h1><p className="mt-2 text-muted-foreground">{children}</p></div></Shell>;

/** Opened from an email. A link for one time books that time. The general link shows every open time. */
export default async function Book({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ t?: string; gone?: string }> }) {
  const { token } = await params, who = readToken(token), closed = <Note title="This link no longer works">Reply to the email you received and we'll find a time that suits you.</Note>;
  if (!who) return closed;
  const c = await company(who.companyId).catch(() => null), p = await selectedContact(who.companyId);
  if (!c || c.suppressed || p?.id !== who.contactId) return closed;
  const s = await settings();
  const m = await one<{ start_at: Date; meet_link: string | null }>(`select start_at, meet_link from meetings where company_id=$1 and status='booked'`, [c.id]);
  if (m && +new Date(m.start_at) < Date.now()) return <Note title="This call has already taken place">To talk again, reply to the email and we'll find a time.</Note>;
  const { t, gone } = await searchParams, chosen = timeParam(t);
  if (chosen && !m && +chosen > Date.now()) return <Shell><Direct token={token} time={chosen.toISOString()} first={p.name.split(' ')[0]} host={s.senderName} /></Shell>;
  let times: Date[] = [];
  try { times = await openTimes(c.id); } catch (e) {
    await recordError(e, { step: 'reply.process', doing: 'Showing open times', outcome: 'handed', companyId: c.id });
    if (!m) return <Note title="The calendar can't be reached right now">Try again in a few minutes, or reply to the email with a time that suits you.</Note>;
  }
  return <Shell><Picker token={token} times={times.map((x) => x.toISOString())} asked={(chosen ?? timeParam(gone))?.toISOString() ?? null}
    booked={m ? { start: new Date(m.start_at).toISOString(), meet: m.meet_link } : null} first={p.name.split(' ')[0]} host={s.senderName} hostTitle={s.senderTitle} /></Shell>;
}
