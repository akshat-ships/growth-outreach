import { Radar } from 'lucide-react';
import { q } from '@/lib/db';
import Link from 'next/link';
import { findContactsAgain, startDiscovery } from '../actions';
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
  const run = runs.find((r) => r.id === pick), n = run?.stats ?? {};
  const made = pick ? await q<{ status: string; n: number }>(`select status, count(*)::int n from companies where run_id=$1 group by 1`, [pick]) : [];
  const by = (...s: string[]) => made.filter((m) => s.includes(m.status)).reduce((a, m) => a + m.n, 0), all = made.reduce((a, m) => a + m.n, 0);
  const waiting = by('discovered', 'researching'), dropped = by('not_a_fit'), look = by('needs_review'), alone = by('contact_unavailable'), ready = all - waiting - dropped - look - alone;
  const stuck = pick ? await q<{ error: string; n: number }>(`select coalesce(t.error,'no reason recorded') error, count(distinct t.company_id)::int n from tasks t join companies c on c.id=t.company_id where c.run_id=$1 and t.type='contact.find' and t.status in ('blocked','failed') and c.status='icp_qualified' group by 1 order by 2 desc limit 2`, [pick]) : [];
  return <>
    <PageHeader title="Discovery" actions={<form action={startDiscovery}><Submit pendingText="Starting">Start discovery</Submit></form>}>Runs on weekdays at 8:00 AM IST through GitHub Actions. Reads funding news it hasn't read before, newest first, and goes back up to 8 weeks until the shortlist is full of companies you don't have yet.</PageHeader>
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="self-start"><CardHeader><CardTitle>Runs</CardTitle></CardHeader>{runs.length ? <ul className="divide-y divide-border">{runs.map((r) => <li key={r.id}><a href={`/discovery?run=${r.id}`} className={`block px-4 py-2.5 text-[13px] hover:bg-muted ${r.id === pick ? 'bg-primary-soft/50' : ''}`}>
        <div className="font-semibold">{TRIG[r.trigger as keyof typeof TRIG]}</div><div className="text-xs text-muted-foreground">{r.n} candidates · <When d={r.created_at} /></div></a></li>)}</ul> : <Empty icon={Radar} title="No runs yet" />}</Card>
      <Card><CardHeader><div><CardTitle>Candidates</CardTitle><CardDescription>Every company found in this run and why it was kept or left out.</CardDescription></div></CardHeader>
        {run && n.found != null && <div className="grid gap-1 border-b border-border bg-muted/40 px-4 py-3 text-[13px]">
          <p>{n.unread != null && <>Read <b>{n.unread}</b> new articles over {n.weeks} {n.weeks === 1 ? 'week' : 'weeks'}. </>}Found <b>{n.found}</b> companies: <b>{n.shortlisted} new</b>, {n.known} already in your database, {n.rejected} outside Series A to C or not B2B software, {n.hold} on hold{n.over_limit ? `, ${n.over_limit} left for the next run` : ''}.</p>
          {n.retried > 0 && <p>This includes {n.retried} that earlier runs had left on hold.</p>}
          {n.fixed?.length > 0 && <p>Corrected {n.fixed.length} wrong {n.fixed.length === 1 ? 'website' : 'websites'} from earlier runs and researched {n.fixed.length === 1 ? 'it' : 'them'} again: {n.fixed.map((x: any) => `${x.name} (${x.from} to ${x.to})`).join(', ')}.</p>}
          {all > 0 && <p>Of the {all} new: <b>{ready} scored as a fit and went on to outreach</b>, {dropped} scored too low{waiting ? `, ${waiting} still being researched` : ''}.</p>}
          {look > 0 && <p><b>{look} need your decision</b>. Contacts are only looked up once a company counts as a fit, so approve the good ones on <Link href="/" className="underline">Overview</Link>.</p>}
          {alone > 0 && <div className="flex flex-wrap items-center gap-2"><p><b>{alone} have no usable contact</b> yet.</p><form action={findContactsAgain}><Submit size="sm" variant="outline" pendingText="Starting">Look for contacts again</Submit></form></div>}
          {stuck.map((t) => <div key={t.error} className="flex flex-wrap items-center gap-2 text-destructive"><p>Contacts for {t.n} {t.n === 1 ? 'company' : 'companies'} are waiting: {t.error.slice(0, 220)}</p><form action={findContactsAgain}><Submit size="sm" variant="outline" pendingText="Starting">Try again</Submit></form></div>)}
          {Object.entries((n.sources ?? {}) as Record<string, { count: number; note?: string }>).filter(([, s]) => s.note).map(([k, s]) => <p key={k} className="text-warning">{k} could not be read: {s.note}</p>)}</div>}
        {cands.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Stage</TableHead><TableHead>Outcome</TableHead><TableHead className="min-w-64">Why</TableHead><TableHead>Source</TableHead></TableRow></TableHeader>
          <TableBody>{cands.map((c) => { const [l, t] = OUT[c.outcome as keyof typeof OUT]; return <TableRow key={c.id}><TableCell>{c.cid ? <CompanyLink id={c.cid} name={c.name} /> : <span className="font-medium">{c.name}</span>}<div className="text-xs text-muted-foreground">{c.domain ?? 'Website unknown'}</div></TableCell>
            <TableCell className="text-[13px]">{c.stage ?? '·'}</TableCell><TableCell><Badge tone={t}>{l}</Badge></TableCell><TableCell className="text-[13px] text-muted-foreground">{c.reason}</TableCell>
            <TableCell className="text-xs">{(c.sources ?? []).slice(0, 2).map((s: any, i: number) => <div key={i}><Out href={s.url}>{s.source ?? 'Article'}</Out></div>)}</TableCell></TableRow>; })}</TableBody></Table>
          : <Empty icon={Radar} title="Nothing in this run">Start discovery to search this week's funding news.</Empty>}</Card>
    </div>
  </>;
}
