import './globals.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { COOKIE, needsSetup, open, valid } from '@/lib/auth';
import { isDemo } from '@/lib/config';
import { one } from '@/lib/db';
import { pending } from '@/lib/orchestrator';
import { Flash, Live, Nav } from '@/components/client';

export const metadata: Metadata = { title: 'Growth Ops', description: 'Outbound research and outreach for Sprinto' };
export const dynamic = 'force-dynamic';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  if (needsSetup() || !(open() || valid(jar.get(COOKIE)?.value))) return <html lang="en"><body>{children}</body></html>;
  const n = await one<{ drafts: number; reviews: number }>(`select (select count(*)::int from messages where status='draft') drafts, (select count(*)::int from reviews where resolved_at is null) reviews`);
  const p = await pending(), busy = p.app + p.github > 0, flash = jar.get('flash')?.value ?? '';
  return <html lang="en"><body>
    <aside className="side">
      <Link href="/" className="brand">Growth<br /> Ops</Link>
      <Nav items={[{ href: '/', label: 'Today', count: n!.reviews }, { href: '/drafts', label: 'Drafts', count: n!.drafts }, { href: '/companies', label: 'Companies' }, { href: '/replies', label: 'Replies' }, { href: '/meetings', label: 'Meetings' }, { href: '/crm', label: 'CRM' }, { href: '/runs', label: 'Discovery' }, { href: '/learning', label: 'Writing style' }, { href: '/performance', label: 'Performance' }, { href: '/settings', label: 'Settings' }]} />
      <div className="mode">{isDemo() ? 'Demo mode' : 'Live mode'}</div>
    </aside>
    <div>
      {isDemo() && <div className="demo">Demo mode. Companies and people are fictional, and nothing is really sent or booked.</div>}
      <main>{children}</main>
    </div>
    <Live busy={busy} /><Flash text={flash} />
  </body></html>;
}
