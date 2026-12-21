import { CalendarCheck, Clock, Video } from 'lucide-react';
import { q } from '@/lib/db';
import { settings } from '@/lib/settings';
import { fmtSlot } from '@/lib/rules/slots';
import { CompanyLink, day, Empty, Out, PageHeader, StatusBadge } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Meetings' };
export default async function Meetings() {
  const [booked, open, s] = await Promise.all([
    q(`select m.*, c.name, p.name pname, p.title ptitle, p.email from meetings m join companies c on c.id=m.company_id left join contacts p on p.id=m.contact_id where m.status='booked' order by m.start_at`),
    q(`select c.id, c.name, c.status, s.times_proposed, s.reply_round, p.name pname from agent_state s join companies c on c.id=s.company_id left join contacts p on p.company_id=c.id and p.selected
       where c.status in ('interested','meeting_scheduling') and jsonb_array_length(s.times_proposed) > 0 order by s.updated_at desc`), settings()]);
  const now = Date.now(), next = booked.filter((m) => +new Date(m.start_at) > now), past = booked.filter((m) => +new Date(m.start_at) <= now);
  return <>
    <PageHeader title="Meetings">Introductory calls are 30 minutes, on weekdays between 10:00 AM and 6:00 PM IST, with at least {s.gapMinutes} minutes between them. The agent books them on your Google Calendar with a Meet link.</PageHeader>
    <Card className="mb-6">
      <CardHeader><div><CardTitle>Upcoming</CardTitle><CardDescription>{next.length} booked</CardDescription></div></CardHeader>
      {next.length ? <ul className="divide-y divide-border">{next.map((m) => <li key={m.id} className="flex flex-wrap items-center gap-4 px-4 py-3.5">
        <div className="grid w-14 shrink-0 place-items-center rounded-md border border-success/25 bg-success-soft py-1.5 text-success"><span className="text-[11px] font-semibold">{day(m.start_at).split(' ')[0]}</span><span className="text-lg font-bold leading-tight tnum">{day(m.start_at).split(' ')[1]}</span><span className="text-[10px] font-semibold">{day(m.start_at).split(' ')[2]}</span></div>
        <div className="min-w-0 flex-1"><CompanyLink id={m.company_id} name={m.name} /><div className="text-[13px] text-muted-foreground">{m.pname}, {m.ptitle}</div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px]"><span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{fmtSlot(m.start_at).split(', ')[1]}</span>
            {m.meet_link ? <Out href={m.meet_link} className="inline-flex items-center gap-1"><Video className="size-3.5" />Google Meet</Out> : m.simulated ? <Badge tone="outline">Simulated</Badge> : null}
            {m.event_link && <Out href={m.event_link}>Open in Calendar</Out>}</div></div></li>)}</ul>
        : <Empty icon={CalendarCheck} title="No calls booked yet">When someone agrees a time, the agent books it and it shows here.</Empty>}
    </Card>
    <Card className="mb-6">
      <CardHeader><div><CardTitle>Agreeing a time</CardTitle><CardDescription>The agent offers times and keeps going until both sides agree, up to {s.maxRounds} rounds.</CardDescription></div></CardHeader>
      {open.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Times offered</TableHead><TableHead>Round</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>{open.map((c) => <TableRow key={c.id}><TableCell><CompanyLink id={c.id} name={c.name} /><div className="text-xs text-muted-foreground">{c.pname}</div></TableCell>
          <TableCell className="text-[13px] tnum">{c.times_proposed.map((t: string) => <div key={t}>{fmtSlot(t)}</div>)}</TableCell><TableCell className="tnum">{c.reply_round} of {s.maxRounds}</TableCell><TableCell><StatusBadge s={c.status} /></TableCell></TableRow>)}</TableBody></Table>
        : <Empty icon={Clock} title="No times being discussed" />}
    </Card>
    {past.length > 0 && <Card><CardHeader><CardTitle>Past calls</CardTitle></CardHeader><ul className="divide-y divide-border">{past.map((m) => <li key={m.id} className="flex justify-between gap-3 px-4 py-2.5 text-[13px]"><CompanyLink id={m.company_id} name={m.name} /><span className="text-muted-foreground tnum">{fmtSlot(m.start_at)}</span></li>)}</ul></Card>}
  </>;
}
