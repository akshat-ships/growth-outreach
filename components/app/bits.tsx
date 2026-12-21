import Link from 'next/link';
import { BadgeCheck, CircleHelp, Globe, PenLine, Search } from 'lucide-react';
import { Badge, type Tone } from '@/components/ui/badge';
import { STATUS, type Status } from '@/lib/rules/status';
import { SIGNALS, SIGNAL_NAME, WEIGHT, type Signal } from '@/lib/rules/stage2';
import { clock, ist } from '@/lib/rules/slots';
import { cn } from '@/lib/utils';

export const TONE: Record<Status, Tone> = {
  discovered: 'neutral', researching: 'neutral', icp_qualified: 'info', contact_identified: 'info', pending_approval: 'warning', email_sent: 'info',
  replied: 'info', interested: 'success', meeting_scheduling: 'success', meeting_booked: 'success', not_a_fit: 'neutral', rejected: 'neutral',
  no_response: 'neutral', follow_up_due: 'info', contact_unavailable: 'danger', needs_review: 'danger',
};
export const StatusBadge = ({ s }: { s: Status }) => <Badge tone={TONE[s]}>{STATUS[s]}</Badge>;

export function PageHeader({ title, children, actions }: { title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0"><h1 className="text-[22px] font-bold tracking-tight">{title}</h1>{children && <p className="mt-1 max-w-2xl text-[13.5px] text-muted-foreground">{children}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}
export function Empty({ icon: I, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children?: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-2 px-6 py-10 text-center"><I className="size-6 text-muted-foreground" /><p className="text-sm font-semibold">{title}</p>{children && <div className="max-w-sm text-[13px] text-muted-foreground">{children}</div>}</div>;
}

const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const when = (d: Date | string) => { const l = ist(new Date(d)); return `${l.getUTCDate()} ${M[l.getUTCMonth()]}, ${clock(l)}`; };
export const day = (d: Date | string) => { const l = ist(new Date(d)); return `${D[l.getUTCDay()]} ${l.getUTCDate()} ${M[l.getUTCMonth()]}`; };
export const When = ({ d, className }: { d: Date | string; className?: string }) => <time className={cn('whitespace-nowrap text-xs text-muted-foreground tnum', className)} dateTime={new Date(d).toISOString()}>{when(d)}</time>;
export const Out = ({ href, children, className }: { href?: string | null; children: React.ReactNode; className?: string }) =>
  href && /^https?:\/\//i.test(href) && !/demo\.example/.test(href) ? <a href={href} target="_blank" rel="noreferrer noopener" className={cn('underline decoration-border underline-offset-2 hover:decoration-foreground', className)}>{children}</a> : <span className={className}>{children}</span>;
export const CompanyLink = ({ id, name }: { id: number; name: string }) => <Link href={`/companies/${id}`} className="font-semibold hover:text-primary">{name}</Link>;

export const BASIS = { page: ['Read on the page', Globe], snippet: ['Search result only', Search], inferred: ['Inferred', CircleHelp], manual: ['Added by you', PenLine] } as const;
export const Basis = ({ b }: { b: keyof typeof BASIS }) => { const [label, I] = BASIS[b]; return <span title={label} className="inline-flex items-center gap-1 text-xs text-muted-foreground"><I className="size-3.5" aria-hidden />{label}</span>; };

/** Score out of 100 with the qualify and review lines marked. */
export function Score({ total, qualifyAt = 70, reviewAt = 40, wide }: { total?: number | null; qualifyAt?: number; reviewAt?: number; wide?: boolean }) {
  if (total == null) return <span className="text-xs text-muted-foreground">Not scored</span>;
  const tone = total >= qualifyAt ? 'bg-success' : total >= reviewAt ? 'bg-warning' : 'bg-slate-400';
  return <div className={cn('flex items-center gap-2', wide ? 'w-full' : 'w-32')} role="img" aria-label={`${total} of 100`}>
    <div className="relative h-1.5 flex-1 rounded-full bg-muted">
      <div className={cn('absolute inset-y-0 left-0 rounded-full', tone)} style={{ width: `${total}%` }} />
      <div className="absolute -inset-y-0.5 w-px bg-foreground/40" style={{ left: `${qualifyAt}%` }} />
    </div>
    <span className="w-7 text-right text-[13px] font-bold tnum">{total}</span>
  </div>;
}
export function SignalBars({ points }: { points?: Record<Signal, number> }) {
  if (!points) return null;
  return <div className="grid gap-2.5">{SIGNALS.map((s) => <div key={s} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
    <span className="text-[13px]">{SIGNAL_NAME[s]}</span><span className="text-xs text-muted-foreground tnum"><b className="text-foreground">{points[s]}</b> / {WEIGHT[s]}</span>
    <div className="col-span-2 h-1.5 rounded-full bg-muted"><div className={cn('h-full rounded-full', points[s] ? 'bg-primary' : '')} style={{ width: `${(points[s] / WEIGHT[s]) * 100}%` }} /></div>
  </div>)}</div>;
}
export const Verified = () => <BadgeCheck className="inline size-3.5 text-success" aria-label="Verified" />;
