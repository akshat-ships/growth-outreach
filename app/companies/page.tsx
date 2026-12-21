import Link from 'next/link';
import { Building2, Search } from 'lucide-react';
import { q } from '@/lib/db';
import { STATUS, type Status } from '@/lib/rules/status';
import { CompanyLink, Empty, PageHeader, Score, StatusBadge, When } from '@/components/app/bits';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Companies' };
export default async function Companies({ searchParams }: { searchParams: Promise<{ status?: string; find?: string }> }) {
  const { status, find = '' } = await searchParams, s = status && status in STATUS ? status : null;
  const [counts, rows] = await Promise.all([q<{ status: Status; n: number }>('select status, count(*)::int n from companies group by status'),
    q(`select c.*, p.name pname, p.title ptitle, p.email, (select string_agg(distinct source, ', ') from company_sources x where x.company_id=c.id) src from companies c left join contacts p on p.company_id=c.id and p.selected
      where ($1::text is null or c.status=$1) and ($2='' or c.name ilike '%'||$2||'%' or c.domain ilike '%'||$2||'%') order by c.updated_at desc limit 300`, [s, find.slice(0, 80)])]);
  const chip = (href: string, label: string, n: number, on: boolean) => <Link key={href} href={href} className={cn('rounded-md border px-2.5 py-1 text-[13px] font-medium transition-colors', on ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card hover:bg-muted')}>{label} <span className="tnum text-muted-foreground">{n}</span></Link>;
  return <>
    <PageHeader title="Companies" actions={<form className="flex gap-2"><div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><Input name="find" defaultValue={find} placeholder="Name or website" aria-label="Find a company" className="w-56 pl-8" /></div><Button variant="outline">Find</Button></form>}>
      Every company the engine looked at, with its score and the evidence behind it.</PageHeader>
    <div className="mb-4 flex flex-wrap gap-1.5">{chip('/companies', 'All', counts.reduce((a, b) => a + b.n, 0), !s)}{(Object.keys(STATUS) as Status[]).filter((k) => counts.some((c) => c.status === k)).map((k) => chip(`/companies?status=${k}`, STATUS[k], counts.find((c) => c.status === k)!.n, s === k))}</div>
    <Card>{rows.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Score</TableHead><TableHead>Contact</TableHead><TableHead>Found in</TableHead><TableHead>Status</TableHead><TableHead>Updated</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map((c) => <TableRow key={c.id}>
        <TableCell><CompanyLink id={c.id} name={c.name} /><div className="text-xs text-muted-foreground">{c.domain}{c.stage ? ` · ${c.stage}` : ''}</div></TableCell>
        <TableCell><Score total={c.stage2?.total} />{c.stage2?.stop && <div className="mt-1 text-xs text-muted-foreground">{c.stage2.stop === 'certified' ? 'Already certified' : 'Not B2B'}</div>}</TableCell>
        <TableCell>{c.pname ? <><div className="font-medium">{c.pname}</div><div className="text-xs text-muted-foreground">{c.ptitle}</div></> : <span className="text-muted-foreground">·</span>}</TableCell>
        <TableCell className="text-xs text-muted-foreground">{c.src}</TableCell>
        <TableCell><StatusBadge s={c.status} /><div className="mt-1 max-w-56 text-xs text-muted-foreground">{c.status_reason}</div></TableCell>
        <TableCell><When d={c.updated_at} /></TableCell></TableRow>)}</TableBody></Table>
      : <Empty icon={Building2} title="No companies match">Start discovery from Overview, or clear the filter.</Empty>}</Card>
  </>;
}
