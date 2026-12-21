import { Radar } from 'lucide-react';
import { q } from '@/lib/db';
import { startDiscovery } from '../actions';
import { Submit } from '@/components/app/client';
import { CompanyLink, Empty, Out, PageHeader, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Discovery' };
const OUT = { shortlisted: ['Shortlisted', 'success'], rejected: ['Not a fit', 'neutral'], hold: ['On hold', 'warning'], known: ['Already known', 'outline'], over_limit: ['Over the limit', 'outline'] } as const;
const TRIG = { schedule: 'Scheduled', manual: 'Started by you', websites: 'Your websites' };
export default async function Discovery({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const runs = await q(`select r.*, (select count(*)::int from candidates c where c.run_id=r.id) n from runs r order by r.id desc limit 30`);
  const pick = Number((await searchParams).run) || runs[0]?.id;
  const cands = pick ? await q(`select c.*, co.id cid from candidates c left join companies co on co.domain=c.domain where c.run_id=$1 order by case c.outcome when 'shortlisted' then 0 when 'hold' then 1 else 2 end, c.id`, [pick]) : [];
  return <>
    <PageHeader title="Discovery" actions={<form action={startDiscovery}><Submit pendingText="Starting">Start discovery</Submit></form>}>Runs on weekdays at 8:00 AM IST through GitHub Actions. Reads TechCrunch, Google News and search, applies Rubric 1, and shortlists the best few.</PageHeader>
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="self-start"><CardHeader><CardTitle>Runs</CardTitle></CardHeader>{runs.length ? <ul className="divide-y divide-border">{runs.map((r) => <li key={r.id}><a href={`/discovery?run=${r.id}`} className={`block px-4 py-2.5 text-[13px] hover:bg-muted ${r.id === pick ? 'bg-primary-soft/50' : ''}`}>
        <div className="font-semibold">{TRIG[r.trigger as keyof typeof TRIG]}</div><div className="text-xs text-muted-foreground">{r.n} candidates · <When d={r.created_at} /></div></a></li>)}</ul> : <Empty icon={Radar} title="No runs yet" />}</Card>
      <Card><CardHeader><div><CardTitle>Candidates</CardTitle><CardDescription>Every company found in this run and why it was kept or left out.</CardDescription></div></CardHeader>
        {cands.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Stage</TableHead><TableHead>Outcome</TableHead><TableHead className="min-w-64">Why</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
          <TableBody>{cands.map((c) => { const [l, t] = OUT[c.outcome as keyof typeof OUT]; return <TableRow key={c.id}><TableCell>{c.cid ? <CompanyLink id={c.cid} name={c.name} /> : <span className="font-medium">{c.name}</span>}<div className="text-xs text-muted-foreground">{c.domain ?? 'Website unknown'}</div></TableCell>
            <TableCell className="text-[13px]">{c.stage ?? '·'}</TableCell><TableCell><Badge tone={t}>{l}</Badge></TableCell><TableCell className="text-[13px] text-muted-foreground">{c.reason}</TableCell>
            <TableCell className="text-xs">{(c.sources ?? []).slice(0, 2).map((s: any, i: number) => <div key={i}><Out href={s.url}>{s.source ?? 'Article'}</Out></div>)}</TableCell></TableRow>; })}</TableBody></Table>
          : <Empty icon={Radar} title="Nothing in this run">Start discovery to search this week's funding news.</Empty>}</Card>
    </div>
  </>;
}
