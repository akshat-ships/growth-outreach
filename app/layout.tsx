import './globals.css';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import { COOKIE, needsSetup, open, valid } from '@/lib/auth';
import { isDemo, keys } from '@/lib/config';
import { getMeta, one } from '@/lib/db';
import { settings } from '@/lib/settings';
import { pending } from '@/lib/orchestrator';
import { Flash, Live, Nav } from '@/components/app/client';

export const metadata: Metadata = { title: { default: 'Growth Engine', template: '%s · Growth Engine' }, description: 'Finds Sprinto leads and books meetings with them' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export const dynamic = 'force-dynamic';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  if ((await headers()).get('x-bare')) return <html lang="en"><body>{children}</body></html>;
  if (needsSetup() || !(open() || valid(jar.get(COOKIE)?.value))) return <html lang="en"><body>{children}</body></html>;
  const [n, p, s, beat] = await Promise.all([
    one<{ drafts: number; reviews: number; inbox: number; errors: number }>(`select (select count(*)::int from messages where status='draft') drafts, (select count(*)::int from reviews where resolved_at is null) reviews,
      (select count(*)::int from messages where direction='in' and at > now() - interval '24 hours') inbox,
      (select count(*)::int from incidents where status='open') errors`), pending(), settings(), getMeta<number>('beat:agent')]);
  const asleep = !isDemo() && !!keys.cron() && !!beat && Date.now() - beat > 3 * 3_600_000;
  const flash = jar.get('flash')?.value ?? '';
  return <html lang="en"><body className="min-h-screen lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
    <aside className="sticky top-0 z-30 flex flex-col bg-slate-900 lg:h-screen">
      <Link href="/" className="flex items-center gap-2.5 px-4 py-4 text-white">
        <span className="grid size-7 place-items-center rounded-md bg-primary text-[13px] font-extrabold">G</span>
        <span className="leading-tight"><span className="block text-sm font-bold">Growth Engine</span><span className="block text-[11px] text-slate-400">Sprinto outbound</span></span>
      </Link>
      <div className="pb-2 lg:flex-1 lg:overflow-y-auto">
        <Nav items={[
          { href: '/', label: 'Overview', icon: 'overview', count: n!.reviews, group: 'Work' }, { href: '/live', label: 'Live', icon: 'live', group: 'Work' }, { href: '/review', label: 'Review', icon: 'review', count: n!.drafts, group: 'Work' },
          { href: '/inbox', label: 'Inbox', icon: 'inbox', group: 'Work' }, { href: '/meetings', label: 'Meetings', icon: 'meetings', group: 'Work' },
          { href: '/pipeline', label: 'Pipeline', icon: 'pipeline', group: 'Work' }, { href: '/companies', label: 'Companies', icon: 'companies', group: 'Work' },
          { href: '/discovery', label: 'Discovery', icon: 'discovery', group: 'Engine' }, { href: '/learning', label: 'Learning', icon: 'learning', group: 'Engine' }, { href: '/proof', label: 'Proof', icon: 'proof', group: 'Engine' }, { href: '/evals', label: 'Evals', icon: 'evals', group: 'Engine' },
          { href: '/mistakes', label: 'Errors', icon: 'mistakes', count: n!.errors, group: 'Engine' }, { href: '/crm', label: 'CRM sync', icon: 'crm', group: 'Engine' },
          { href: '/settings', label: 'Settings', icon: 'settings', group: 'Engine' }]} />
      </div>
      <div className="hidden border-t border-white/10 px-4 py-3 text-xs text-slate-400 lg:block">
        <div className="flex items-center gap-2"><span className={`size-2 rounded-full ${s.autonomous ? 'bg-emerald-400' : 'bg-amber-400'}`} />{s.autonomous ? 'Agent running' : 'Agent paused'}</div>
        <div className="mt-1">{isDemo() ? 'Demo mode' : 'Live mode'}{s.testInbox && ' · Test inbox on'}</div>
      </div>
    </aside>
    <div className="min-w-0">
      {isDemo() && <div className="border-b border-warning/25 bg-warning-soft px-5 py-2 text-[13px] text-warning lg:px-8">Demo mode: fictional companies and people. Nothing is really sent or booked.</div>}
      {!isDemo() && s.testInbox && <div className="border-b border-primary/20 bg-primary-soft px-5 py-2 text-[13px] text-primary lg:px-8">Test inbox is on: every email goes to {s.testInbox}, not to prospects.</div>}
      {asleep && <div className="border-b border-destructive/20 bg-destructive-soft px-5 py-2 text-[13px] text-destructive lg:px-8">The agent hasn't been woken for {Math.round((Date.now() - beat!) / 3_600_000)} hours, so replies are only read while this page is open. Check the Agent workflow under Actions on GitHub.</div>}
      <main className="mx-auto max-w-[1280px] px-5 py-6 lg:px-8 lg:py-8">{children}</main>
    </div>
    <Live busy={p.app + p.github > 0} /><Flash text={flash} />
  </body></html>;
}
