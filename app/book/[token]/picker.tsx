'use client';
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck, Clock, Globe, Loader2, Video } from 'lucide-react';
import { bookTime } from '../actions';
import { cn } from '@/lib/utils';

const IST = 'Asia/Kolkata';
const fmt = (d: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(d));
const dayKey = (d: string, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(d));
const time = (d: string, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(d)).replace(/\u202f/g, ' '); // Node and browsers use different spaces here
const long = (d: string, tz: string) => `${fmt(d, tz, { weekday: 'long', day: 'numeric', month: 'long' })}, ${time(d, tz)}`;
const zone = (tz: string) => (tz === IST ? 'India time' : tz.split('/').at(-1)!.replace(/_/g, ' ') + ' time');

type P = { token: string; times: string[]; asked: string | null; booked: { start: string; meet: string | null } | null; first: string; host: string; hostTitle: string };
export function Picker({ token, times, asked, booked, first, host, hostTitle }: P) {
  const [tz, setTz] = useState(IST), [mine, setMine] = useState(IST), [moving, setMoving] = useState(false);
  // Times start in India time, as in the email, then switch to the visitor's own clock once the browser says what it is.
  useEffect(() => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z && z !== 'Asia/Calcutta') { setMine(z); setTz(z); } }, []);
  const open = asked && times.includes(asked) ? asked : null, gone = !!asked && !open && !booked;
  const [pick, setPick] = useState<string | null>(open);
  const days = useMemo(() => { const g = new Map<string, string[]>(); for (const t of times) { const k = dayKey(t, tz); g.set(k, [...(g.get(k) ?? []), t]); } return [...g]; }, [times, tz]);
  const [day, setDay] = useState<string | null>(null);
  const near = asked ? days.find(([k]) => k >= dayKey(asked, tz))?.[0] : undefined;
  const on = (day && days.some(([k]) => k === day) ? day : null) ?? (pick ? dayKey(pick, tz) : null) ?? near ?? days[0]?.[0];
  const [state, act, busy] = useActionState(bookTime, null), confirm = useRef<HTMLDivElement>(null);
  const choose = (t: string) => { setPick(t); requestAnimationFrame(() => confirm.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })); };

  if (booked && !moving) return <section className="rounded-xl border border-border bg-card p-6 sm:p-8">
    <CalendarCheck className="size-8 text-success" aria-hidden />
    <h1 className="mt-3 text-2xl font-bold tracking-tight">You're booked, {first}</h1>
    <p className="mt-3 text-lg font-semibold">{long(booked.start, tz)}</p>
    <p className="text-muted-foreground">{zone(tz)}{tz !== IST && ` (${time(booked.start, IST)} India time)`}, 30 minutes with {host}</p>
    <p className="mt-4 text-muted-foreground">The calendar invite is on its way to your inbox.</p>
    <div className="mt-6 flex flex-wrap gap-3">
      {booked.meet && <a href={booked.meet} className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-5 font-semibold text-white hover:bg-primary/90"><Video className="size-4" aria-hidden />Open Google Meet</a>}
      {times.length > 0 && <button onClick={() => { setMoving(true); setPick(null); }} className="h-11 cursor-pointer rounded-lg border border-input bg-card px-5 font-semibold hover:bg-muted">Change the time</button>}
    </div>
  </section>;

  return <section className="rounded-xl border border-border bg-card">
    <header className="border-b border-border p-6 sm:px-8">
      <h1 className="text-2xl font-bold tracking-tight">{booked ? 'Pick a new time' : `Pick a time, ${first}`}</h1>
      <p className="mt-1 text-muted-foreground">Introductory call with {host}{hostTitle && `, ${hostTitle}`}</p>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        <li className="flex items-center gap-1.5"><Clock className="size-4" aria-hidden />30 minutes</li><li className="flex items-center gap-1.5"><Video className="size-4" aria-hidden />Google Meet</li>
        <li className="flex items-center gap-1.5"><Globe className="size-4" aria-hidden />{mine === IST ? 'India time' : <label>Times in <select value={tz} onChange={(e) => { setTz(e.target.value); setDay(null); }} className="cursor-pointer rounded border border-input bg-card px-1.5 py-0.5 text-foreground"><option value={mine}>{zone(mine)}</option><option value={IST}>India time</option></select></label>}</li>
      </ul>
      {booked && <p className="mt-3 text-sm">Now booked for <b>{long(booked.start, tz)}</b>. <button onClick={() => setMoving(false)} className="cursor-pointer text-primary underline underline-offset-2">Keep it</button></p>}
    </header>
    {gone && !state && <p role="status" className="border-b border-warning/25 bg-warning-soft px-6 py-3 text-warning sm:px-8">{long(asked!, tz)} is no longer open. Here are the closest times.</p>}
    {!days.length ? <p className="p-6 text-muted-foreground sm:px-8">There are no open times in the next two weeks. Reply to the email with a time that suits you.</p> : <>
      <div className="p-6 pb-4 sm:px-8">
        <h2 className="mb-2 text-sm font-semibold">Day</h2>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">{days.map(([k, ts]) => <button key={k} type="button" aria-pressed={k === on} onClick={() => { setDay(k); setPick(null); }}
          className={cn('grid min-w-[68px] shrink-0 cursor-pointer place-items-center rounded-lg border px-2 py-2 transition-colors', k === on ? 'border-primary bg-primary-soft text-primary' : 'border-border hover:border-primary/50')}>
          <span className="text-xs">{fmt(ts[0], tz, { weekday: 'short' })}</span><span className="text-lg font-bold leading-6 tnum">{fmt(ts[0], tz, { day: 'numeric' })}</span><span className="text-xs">{fmt(ts[0], tz, { month: 'short' })}</span></button>)}</div>
        <h2 className="mb-2 mt-4 text-sm font-semibold">Time</h2>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{(days.find(([k]) => k === on)?.[1] ?? []).map((t) => <button key={t} type="button" aria-pressed={t === pick} onClick={() => choose(t)}
          className={cn('h-11 cursor-pointer rounded-lg border text-[15px] font-semibold transition-colors tnum', t === pick ? 'border-primary bg-primary text-white' : 'border-border hover:border-primary/50')}>{time(t, tz)}</button>)}</div>
      </div>
      <div ref={confirm} className="sticky bottom-0 rounded-b-xl border-t border-border bg-card p-6 sm:px-8">
        {state?.problem && <p role="alert" className="mb-3 font-medium text-destructive">{state.problem}</p>}
        <form action={act} className="flex flex-wrap items-center justify-between gap-3">
          <input type="hidden" name="token" value={token} /><input type="hidden" name="time" value={pick ?? ''} />
          <p aria-live="polite" className="min-w-0">{pick ? <><b>{long(pick, tz)}</b><span className="block text-sm text-muted-foreground">{zone(tz)}{tz !== IST && ` (${time(pick, IST)} India time)`}</span></> : <span className="text-muted-foreground">Choose a time above</span>}</p>
          <button disabled={!pick || busy} className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-6 font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? 'Booking' : booked ? 'Move the call' : 'Book this time'}</button>
        </form>
      </div></>}
  </section>;
}
