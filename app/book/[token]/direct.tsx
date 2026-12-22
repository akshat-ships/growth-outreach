'use client';
import { useActionState, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { bookTime } from '../actions';
import { IST, long, useZone, zone } from './zone';

/**
 * They chose this time in the email, so opening it books it: no second choice to make.
 * The booking is sent by the page once a person is looking at it. Mail scanners fetch links without running
 * the page or showing it, so a scan alone books nothing.
 */
export function Direct({ token, time, first, host }: { token: string; time: string; first: string; host: string }) {
  const [state, act, busy] = useActionState(bookTime, null), form = useRef<HTMLFormElement>(null), sent = useRef(false), { tz } = useZone();
  useEffect(() => {
    const go = () => { if (sent.current || document.visibilityState !== 'visible' || navigator.webdriver) return; sent.current = true; form.current?.requestSubmit(); };
    const t = setTimeout(go, 400);
    document.addEventListener('visibilitychange', go);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', go); };
  }, []);
  return <section className="rounded-xl border border-border bg-card p-6 sm:p-8" aria-live="polite">
    <h1 className="text-2xl font-bold tracking-tight">{state?.problem ? `Sorry, ${first}` : `Booking your call, ${first}`}</h1>
    <p className="mt-3 text-lg font-semibold">{long(time, tz)}</p>
    <p className="text-muted-foreground">{zone(tz)}{tz !== IST && ` (${long(time, IST)} India time)`}, 30 minutes with {host}</p>
    {state?.problem && <p role="alert" className="mt-4 font-medium text-destructive">{state.problem}</p>}
    <form ref={form} action={act} className="mt-6 flex flex-wrap items-center gap-4">
      <input type="hidden" name="token" value={token} /><input type="hidden" name="time" value={time} /><input type="hidden" name="direct" value="1" />
      {!state?.problem && <button disabled={busy} className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-6 font-semibold text-white hover:bg-primary/90 disabled:cursor-default disabled:opacity-70">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? 'Booking' : 'Book this time'}</button>}
      <a href={`/book/${token}`} className="text-sm text-primary underline underline-offset-2">Pick a different time</a>
    </form>
  </section>;
}
