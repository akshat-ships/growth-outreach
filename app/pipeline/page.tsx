import Link from 'next/link';
import { q } from '@/lib/db';
import { STATUS, type Status } from '@/lib/rules/status';
import { PageHeader, Score, TONE } from '@/components/app/bits';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Pipeline' };
const COLS: [string, Status[], string][] = [
  ['Qualified', ['icp_qualified', 'contact_identified', 'contact_unavailable'], 'Fits the rubric, contact being found'],
  ['Awaiting you', ['pending_approval'], 'First email ready for review'],
  ['Contacted', ['email_sent', 'follow_up_due', 'no_response'], 'Waiting for a reply'],
  ['In conversation', ['replied', 'interested', 'needs_review'], 'The agent is talking to them'],
  ['Scheduling', ['meeting_scheduling'], 'Agreeing a time'],
  ['Booked', ['meeting_booked'], 'Meeting on the calendar'],
];
const BAR: Record<string, string> = { neutral: 'bg-slate-300', info: 'bg-primary', success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive', outline: 'bg-slate-300' };
export default async function Pipeline() {
  const rows = await q(`select c.id, c.name, c.status, c.stage, c.stage2->>'total' score, c.updated_at, p.name pname from companies c left join contacts p on p.company_id=c.id and p.selected order by c.updated_at desc`);
  const closed = rows.filter((r) => ['not_a_fit', 'rejected', 'discovered', 'researching'].includes(r.status));
  return <>
    <PageHeader title="Pipeline">Each company moves left to right on its own. Cards with a red edge need you.</PageHeader>
    <div className="-mx-5 overflow-x-auto px-5 pb-2 lg:-mx-8 lg:px-8"><div className="grid min-w-[1080px] grid-cols-6 gap-3">
      {COLS.map(([title, sts, hint]) => { const cards = rows.filter((r) => sts.includes(r.status)); return <section key={title} className={cn('flex min-h-64 flex-col rounded-lg border border-border bg-muted/50', title === 'Booked' && 'border-success/25 bg-success-soft/60')}>
        <header className="border-b border-border px-3 py-2.5"><div className="flex items-center justify-between"><h2 className="text-[13px] font-semibold">{title}</h2><span className="text-xs font-semibold text-muted-foreground tnum">{cards.length}</span></div><p className="text-[11.5px] text-muted-foreground">{hint}</p></header>
        <ul className="grid content-start gap-2 p-2">{cards.map((c) => <li key={c.id}><Link href={`/companies/${c.id}`} className="relative block overflow-hidden rounded-md border border-border bg-card p-2.5 pl-3.5 transition-colors hover:border-primary/40">
          <span className={cn('absolute inset-y-0 left-0 w-1', BAR[TONE[c.status as Status]])} />
          <div className="truncate text-[13px] font-semibold">{c.name}</div><div className="truncate text-xs text-muted-foreground">{c.pname ?? c.stage ?? '·'}</div>
          <div className="mt-2"><Score total={c.score == null ? null : +c.score} wide /></div>
          <div className="mt-1.5 text-[11px] text-muted-foreground">{STATUS[c.status as Status]}</div></Link></li>)}</ul></section>; })}
    </div></div>
    {closed.length > 0 && <section className="mt-6"><h2 className="mb-2 text-[13px] font-semibold text-muted-foreground">Out of the pipeline ({closed.length})</h2>
      <ul className="flex flex-wrap gap-2">{closed.map((c) => <li key={c.id}><Link href={`/companies/${c.id}`} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[13px] hover:border-primary/40">{c.name}<span className="text-xs text-muted-foreground">{STATUS[c.status as Status]}</span></Link></li>)}</ul></section>}
  </>;
}
