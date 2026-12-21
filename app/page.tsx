import Link from 'next/link';
import { ArrowRight, CalendarCheck, CheckCircle2, Inbox, MailCheck, Play, Radar } from 'lucide-react';
import { one, q } from '@/lib/db';
import { AGENTS, pending } from '@/lib/orchestrator';
import { isDemo } from '@/lib/config';
import { DEMO_EXTRA } from '@/lib/demo/data';
import { fmtSlot } from '@/lib/rules/slots';
import { researchSites, startDiscovery } from './actions';
import { Submit } from '@/components/app/client';
import { Escalation, type ReviewRow } from '@/components/app/escalation';
import { CompanyLink, day, Empty, PageHeader, Score, StatusBadge, When } from '@/components/app/bits';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Overview' };
const AGENT_NAMES = ['Discovery', 'Company research', 'ICP qualification', 'Contact discovery', 'Outreach', 'Reply management', 'CRM operations', 'Feedback and learning'];

export default async function Overview() {
  const [f, reviews, drafts, fits, upcoming, running, last, p] = await Promise.all([
    one(`select count(*)::int found,
      count(*) filter (where stage2->>'verdict'='qualify' or exists(select 1 from activity a where a.company_id=c.id and a.to_status='icp_qualified'))::int fit,
      count(*) filter (where exists(select 1 from messages m where m.company_id=c.id and m.kind='intro' and m.status='sent'))::int contacted,
      count(*) filter (where exists(select 1 from messages m where m.company_id=c.id and m.direction='in' and coalesce(m.analysis->>'intent','') not in ('out_of_office','bounced')))::int replied,
      count(*) filter (where c.status in ('interested','meeting_scheduling','meeting_booked') or exists(select 1 from activity a where a.company_id=c.id and a.to_status in ('interested','meeting_scheduling','meeting_booked')))::int interested,
      count(*) filter (where exists(select 1 from meetings m where m.company_id=c.id and m.status='booked'))::int booked from companies c`),
    q<ReviewRow>('select * from reviews where resolved_at is null order by created_at desc limit 12'),
    q(`select m.id, c.name, c.id cid from messages m join companies c on c.id=m.company_id where m.status='draft' order by m.at`),
    q(`select c.*, p.name pname, p.title ptitle from companies c left join contacts p on p.company_id=c.id and p.selected where c.status not in ('not_a_fit','discovered','researching') and c.stage2 is not null order by c.updated_at desc limit 8`),
    q(`select m.*, c.name, p.name pname from meetings m join companies c on c.id=m.company_id left join contacts p on p.id=m.contact_id where m.status='booked' and m.start_at > now() order by m.start_at limit 5`),
    q<{ type: string; n: number }>(`select type, count(*)::int n from tasks where status='running' or (status='queued' and run_after<=now()) group by type`),
    q<{ agent: string; text: string; at: Date }>(`select distinct on (agent) agent, text, at from (select agent, text, at from activity union all select case when type='crm.sync' then 'CRM operations' when type='learning.capture' then 'Feedback and learning' end, result, finished_at from tasks where status='done' and result is not null and type in ('crm.sync','learning.capture')) x where agent is not null order by agent, at desc`),
    pending(),
  ]);
  const steps: [string, number][] = [['Shortlisted', f.found], ['ICP fit', f.fit], ['Contacted', f.contacted], ['Replied', f.replied], ['Interested', f.interested], ['Meetings booked', f.booked]];
  const need = reviews.length + drafts.length;
  return <>
    <PageHeader title="Overview" actions={<form action={startDiscovery}><Submit pendingText="Starting"><Play />Start discovery</Submit></form>}>
      {p.github ? 'GitHub Actions is reading sources. This page updates by itself.' : running.length ? 'Agents are working. This page updates by itself.' : need ? `${need} ${need === 1 ? 'thing needs' : 'things need'} you. Everything else runs on its own.` : 'Nothing needs you. The agent is handling the conversations.'}
    </PageHeader>

    <Card className="mb-6">
      <CardHeader><div><CardTitle>Path to a meeting</CardTitle><CardDescription>Every company the engine has looked at, and how far it got.</CardDescription></div></CardHeader>
      <ol className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        {steps.map(([label, n], i) => <li key={label} className={`relative border-border px-4 py-4 ${i ? 'border-t sm:border-t-0 lg:border-l' : ''} ${i % 2 ? 'border-l sm:border-l-0' : ''} ${i === 5 ? 'bg-success-soft' : ''}`}>
          <div className={`text-[28px] font-bold leading-none tnum ${i === 5 ? 'text-success' : ''}`}>{n}</div>
          <div className="mt-1.5 flex items-center gap-1 text-[13px] text-muted-foreground">{i === 5 && <CalendarCheck className="size-3.5 text-success" />}{label}</div>
          {i > 0 && <div className="mt-2 text-xs text-muted-foreground tnum">{steps[i - 1][1] ? `${Math.round((n / steps[i - 1][1]) * 100)}% of previous` : '·'}</div>}
        </li>)}
      </ol>
    </Card>

    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
      <div className="grid min-w-0 content-start gap-6">
        <Card>
          <CardHeader><div><CardTitle>Needs you</CardTitle><CardDescription>Only first emails and escalations. The agent handles the rest.</CardDescription></div></CardHeader>
          {drafts.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-primary-soft/50 px-4 py-3">
            <div className="flex items-start gap-2.5"><MailCheck className="mt-0.5 size-4 text-primary" /><div><p className="text-sm font-semibold">{drafts.length} first {drafts.length === 1 ? 'email' : 'emails'} to review</p><p className="text-[13px] text-muted-foreground">{drafts.slice(0, 4).map((d) => d.name).join(', ')}{drafts.length > 4 ? ` and ${drafts.length - 4} more` : ''}</p></div></div>
            <Button asChild size="sm"><Link href="/review">Review<ArrowRight /></Link></Button>
          </div>}
          {reviews.length ? <ul className="divide-y divide-border">{reviews.map((r) => <Escalation key={r.id} r={r} />)}</ul> : !drafts.length && <Empty icon={CheckCircle2} title="All clear">Escalations appear here when the agent can't safely decide.</Empty>}
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Latest qualified companies</CardTitle><CardDescription>Scored on the six-signal rubric. 70 qualifies.</CardDescription></div><Button asChild variant="outline" size="sm"><Link href="/companies">All companies</Link></Button></CardHeader>
          {fits.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Score</TableHead><TableHead>Contact</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{fits.map((c) => <TableRow key={c.id}><TableCell><CompanyLink id={c.id} name={c.name} /><div className="text-xs text-muted-foreground">{c.stage ?? 'Stage unknown'}</div></TableCell>
              <TableCell><Score total={c.stage2?.total} /></TableCell><TableCell>{c.pname ? <><div className="font-medium">{c.pname}</div><div className="text-xs text-muted-foreground">{c.ptitle}</div></> : <span className="text-muted-foreground">Not chosen</span>}</TableCell>
              <TableCell><StatusBadge s={c.status} /></TableCell></TableRow>)}</TableBody></Table>
            : <Empty icon={Radar} title="No companies yet">Start discovery to search the funding news, or paste websites on the right.</Empty>}
        </Card>
      </div>
      <div className="grid content-start gap-6">
        <Card>
          <CardHeader><div><CardTitle>Upcoming meetings</CardTitle><CardDescription>Booked by the agent, with Google Meet.</CardDescription></div></CardHeader>
          {upcoming.length ? <ul className="divide-y divide-border">{upcoming.map((m) => <li key={m.id} className="flex items-center gap-3 px-4 py-3">
            <div className="grid w-12 shrink-0 place-items-center rounded-md border border-success/25 bg-success-soft py-1 text-center text-success"><span className="text-[11px] font-semibold">{day(m.start_at).split(' ')[0]}</span><span className="text-base font-bold leading-tight tnum">{day(m.start_at).split(' ')[1]}</span></div>
            <div className="min-w-0"><CompanyLink id={m.company_id} name={m.name} /><div className="truncate text-xs text-muted-foreground">{m.pname} · {fmtSlot(m.start_at).split(', ')[1]}</div></div></li>)}</ul>
            : <Empty icon={CalendarCheck} title="No meetings yet">When a prospect agrees a time, the agent books it here.</Empty>}
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Research websites</CardTitle><CardDescription>Skip discovery and check companies you already have in mind.</CardDescription></div></CardHeader>
          <CardContent><form action={researchSites} className="grid gap-3"><Field label="Websites" hint={`One per line, up to 25.${isDemo() ? ` In demo mode, try ${DEMO_EXTRA[0]}` : ''}`}><Textarea name="sites" rows={3} required placeholder="acme.com" /></Field><div><Submit variant="outline" pendingText="Queueing">Research these</Submit></div></form></CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Agents</CardTitle><CardDescription>What each one did last.</CardDescription></div><Button asChild variant="ghost" size="sm"><Link href="/inbox"><Inbox />Inbox</Link></Button></CardHeader>
          <ul className="divide-y divide-border">{AGENT_NAMES.map((name) => {
            const on = running.filter((r) => AGENTS[r.type]?.agent === name), l = last.find((a) => a.agent === name);
            return <li key={name} className="flex gap-3 px-4 py-2.5"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${on.length ? 'animate-pulse bg-primary' : l?.text.startsWith('Stopped') ? 'bg-destructive' : 'bg-slate-300'}`} />
              <div className="min-w-0"><div className="text-[13px] font-semibold">{name}</div><div className="text-xs text-muted-foreground">{on.length ? on.map((r) => AGENTS[r.type].doing).join(', ') : l ? <>{l.text} · <When d={l.at} /></> : 'Nothing yet'}</div></div></li>;
          })}</ul>
        </Card>
      </div>
    </div>
  </>;
}
