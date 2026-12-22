'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Activity, CalendarCheck, ClipboardCheck, ListChecks, CircleAlert, Gauge, Inbox, KanbanSquare, Building2, MailCheck, Radar, Settings, Sparkles, RefreshCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function Submit({ children, confirm, pendingText, ...p }: React.ComponentProps<typeof Button> & { confirm?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return <Button {...p} disabled={pending || p.disabled} onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
    {pending ? <><Loader2 className="animate-spin" aria-hidden />{pendingText ?? children}</> : children}
  </Button>;
}

const ICONS = { live: Activity, proof: ClipboardCheck, evals: ListChecks, overview: Gauge, pipeline: KanbanSquare, companies: Building2, review: MailCheck, inbox: Inbox, meetings: CalendarCheck, mistakes: CircleAlert, learning: Sparkles, discovery: Radar, crm: RefreshCcw, settings: Settings } as const;
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS; count?: number; group?: string };
export function Nav({ items }: { items: NavItem[] }) {
  const p = usePathname();
  return <nav aria-label="Main" className="flex gap-0.5 overflow-x-auto px-2 lg:flex-col lg:overflow-visible">
    {items.map((i, k) => {
      const on = i.href === '/' ? p === '/' : p.startsWith(i.href), I = ICONS[i.icon];
      return <div key={i.href} className="contents">
        {i.group && i.group !== items[k - 1]?.group && <div className="hidden px-2.5 pb-1 pt-4 text-[11px] font-semibold text-slate-400 lg:block">{i.group}</div>}
        <Link href={i.href} aria-current={on ? 'page' : undefined}
          className={cn('flex shrink-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white', on && 'bg-white/10 text-white')}>
          <I className="size-4 shrink-0" aria-hidden /><span className="flex-1">{i.label}</span>
          {!!i.count && <span className="rounded bg-primary px-1.5 text-[11px] font-bold tabular-nums text-white">{i.count}</span>}
        </Link>
      </div>;
    })}
  </nav>;
}

/** Keeps the agents moving and the page current while the dashboard is open. The Live page checks for replies every few seconds. */
export function Live({ busy }: { busy: boolean }) {
  const router = useRouter(), was = useRef(busy), live = usePathname() === '/live';
  useEffect(() => {
    let stop = false, t: ReturnType<typeof setTimeout>;
    const beat = async () => {
      let n = 0, far = 0;
      try { const r = await fetch(`/api/tick${live ? '?live=1' : ''}`, { method: 'POST' }); if (r.ok) { const j = await r.json(); n = j.pending; far = j.github; } } catch { /* next time */ }
      if (stop) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
      if (live || ((n || far || was.current) && !typing)) router.refresh();
      was.current = n + far > 0 || (typing && was.current);
      t = setTimeout(beat, n ? 1500 : live || was.current ? 5000 : 30_000);
    };
    t = setTimeout(beat, busy || live ? 700 : 5000);
    return () => { stop = true; clearTimeout(t); };
  }, [busy, live, router]);
  return null;
}

export function Flash({ text }: { text: string }) {
  const [show, set] = useState('');
  useEffect(() => {
    if (!text) return;
    set(text); document.cookie = 'flash=; path=/; max-age=0';
  }, [text]);
  // Timed apart from the prop, so a refresh in between doesn't leave the message up for good.
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => set(''), show.startsWith('!') ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [show]);
  const bad = show.startsWith('!');
  return <div role="status" aria-live="polite" className="fixed bottom-5 right-5 z-50 max-w-sm">
    {show && <div className={cn('rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg', bad ? 'bg-destructive' : 'bg-slate-900')}>{bad ? show.slice(1) : show}</div>}
  </div>;
}
