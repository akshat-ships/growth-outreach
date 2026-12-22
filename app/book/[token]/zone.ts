'use client';
import { useEffect, useState } from 'react';

export const IST = 'Asia/Kolkata';
export const fmt = (d: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(d));
export const dayKey = (d: string, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(d));
export const time = (d: string, tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(d)).replace(/\u202f/g, ' '); // Node and browsers use different spaces here
export const long = (d: string, tz: string) => `${fmt(d, tz, { weekday: 'long', day: 'numeric', month: 'long' })}, ${time(d, tz)}`;
export const zone = (tz: string) => (tz === IST ? 'India time' : tz.split('/').at(-1)!.replace(/_/g, ' ') + ' time');
/** Times start in India time, as in the email, then switch to the visitor's own clock once the browser says what it is. */
export function useZone() {
  const [tz, setTz] = useState(IST), [mine, setMine] = useState(IST);
  useEffect(() => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z && z !== 'Asia/Calcutta') { setMine(z); setTz(z); } }, []);
  return { tz, setTz, mine };
}
