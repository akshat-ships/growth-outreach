import { CheckCircle2 } from 'lucide-react';
import { q } from '@/lib/db';
import { MISTAKE_NAME, MISTAKE_USE, type MistakeKind } from '@/lib/agents/mistakes';
import { CompanyLink, Empty, PageHeader, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import Link from 'next/link';

export const metadata = { title: 'Mistakes' };
export default async function Mistakes({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const k = (await searchParams).kind, kind = k && k in MISTAKE_NAME ? k as MistakeKind : null;
  const [counts, rows] = await Promise.all([
    q<{ kind: MistakeKind; n: number; week: number }>(`select kind, count(*)::int n, count(*) filter (where at > now() - interval '7 days')::int week from mistakes group by kind`),
    q(`select m.*, c.name from mistakes m left join companies c on c.id=m.company_id where ($1::text is null or m.kind=$1) order by m.at desc limit 200`, [kind])]);
  return <>
    <PageHeader title="Mistakes">Everything that went wrong, in one place, and what the engine does with it so it happens less.</PageHeader>
    <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{(Object.keys(MISTAKE_NAME) as MistakeKind[]).map((x) => { const c = counts.find((r) => r.kind === x); return <Link key={x} href={kind === x ? '/mistakes' : `/mistakes?kind=${x}`}
      className={cn('rounded-lg border bg-card p-4 transition-colors hover:border-primary/40', kind === x ? 'border-primary bg-primary-soft/40' : 'border-border')}>
      <div className="flex items-baseline justify-between"><span className="text-[13px] font-semibold">{MISTAKE_NAME[x]}</span><span className="text-xl font-bold tnum">{c?.n ?? 0}</span></div>
      <p className="mt-1 text-xs text-muted-foreground">{c?.week ? `${c.week} this week. ` : ''}{MISTAKE_USE[x]}</p></Link>; })}</div>
    <Card><CardHeader><div><CardTitle>{kind ? MISTAKE_NAME[kind] : 'All mistakes'}</CardTitle><CardDescription>Newest first.</CardDescription></div></CardHeader>
      {rows.length ? <ul className="divide-y divide-border">{rows.map((m) => <li key={m.id} className="grid gap-1 px-4 py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-2"><Badge tone={m.kind === 'escalation' ? 'warning' : 'danger'}>{MISTAKE_NAME[m.kind as MistakeKind]}</Badge>{m.company_id && <CompanyLink id={m.company_id} name={m.name} />}<span className="ml-auto"><When d={m.at} /></span></div>
        <p className="font-medium">{m.summary}</p>{m.detail && <p className="whitespace-pre-line text-muted-foreground">{m.detail}</p>}{m.learned && <p className="text-xs text-primary">Learned: {m.learned}</p>}</li>)}</ul>
        : <Empty icon={CheckCircle2} title="Nothing has gone wrong yet">Rejected drafts, wrong contacts, bounces, negative replies and escalations are all recorded here.</Empty>}</Card>
  </>;
}
