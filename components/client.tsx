'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';

export function Submit({ children, className, name, value, confirm }: { children: React.ReactNode; className?: string; name?: string; value?: string; confirm?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} name={name} value={value} disabled={pending} onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>{children}</button>;
}

export function Nav({ items }: { items: { href: string; label: string; count?: number }[] }) {
  const p = usePathname();
  return <nav aria-label="Main">{items.map((i) => {
    const on = i.href === '/' ? p === '/' : p.startsWith(i.href);
    return <Link key={i.href} href={i.href} aria-current={on ? 'page' : undefined}>{i.label}{i.count ? <span className="count num">{i.count}</span> : null}</Link>;
  })}</nav>;
}

/** Keeps agents working and the page current while the dashboard is open. */
export function Live({ busy }: { busy: boolean }) {
  const router = useRouter(), was = useRef(busy);
  useEffect(() => {
    let stop = false, t: ReturnType<typeof setTimeout>;
    const beat = async () => {
      let n = 0, far = 0;
      try { const r = await fetch('/api/tick', { method: 'POST' }); if (r.ok) { const j = await r.json(); n = j.pending; far = j.github; } } catch { /* try again next time */ }
      if (stop) return;
      // Don't redraw under someone who is typing.
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
      if ((n || far || was.current) && !typing) router.refresh();
      was.current = n + far > 0 || (typing && was.current);
      t = setTimeout(beat, n ? 1500 : was.current ? 5000 : 30_000);
    };
    t = setTimeout(beat, busy ? 700 : 5000);
    return () => { stop = true; clearTimeout(t); };
  }, [busy, router]);
  return null;
}

export function Flash({ text }: { text: string }) {
  const [show, set] = useState('');
  useEffect(() => {
    if (!text) return;
    set(text); document.cookie = 'flash=; path=/; max-age=0';
    const t = setTimeout(() => set(''), text.startsWith('!') ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [text]);
  const bad = show.startsWith('!');
  return <div role="status" aria-live="polite">{show && <div className={`flash${bad ? ' bad' : ''}`}>{bad ? show.slice(1) : show}</div>}</div>;
}
