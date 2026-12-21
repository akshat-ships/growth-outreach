import { Bot, Hand, Inbox as InboxIcon } from 'lucide-react';
import { q } from '@/lib/db';
import { CompanyLink, Empty, PageHeader, StatusBadge, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Inbox' };
const INTENT: Record<string, [string, 'success' | 'info' | 'warning' | 'danger' | 'neutral']> = {
  interested: ['Interested', 'success'], accepts_time: ['Accepted a time', 'success'], suggests_time: ['Suggested a time', 'success'], declines_times: ['Times don\'t work', 'info'],
  maybe: ['Maybe', 'warning'], question: ['Question', 'warning'], not_interested: ['Declined', 'neutral'], unsubscribe: ['Asked to stop', 'neutral'], out_of_office: ['Out of office', 'neutral'], unclear: ['Unclear', 'danger'], bounced: ['Bounced', 'danger'],
};
export default async function Inbox() {
  const [rows, waiting] = await Promise.all([
    q(`select m.*, c.name, c.status cstatus, p.name pname from messages m join companies c on c.id=m.company_id left join contacts p on p.id=m.contact_id where m.direction='in' order by m.at desc limit 200`),
    q(`select c.id, c.name, c.status, c.snooze_until, s.follow_ups, (select max(at) from messages m where m.company_id=c.id and m.status='sent') last from companies c left join agent_state s on s.company_id=c.id where c.status in ('email_sent','follow_up_due','meeting_scheduling') order by last desc nulls last`),
  ]);
  return <>
    <PageHeader title="Inbox">Every reply, what the agent understood, and what it did. Replies it couldn't handle safely go to Overview for you.</PageHeader>
    <Card className="mb-6">
      <CardHeader><div><CardTitle>Replies</CardTitle><CardDescription>Newest first. Checked every few minutes.</CardDescription></div></CardHeader>
      {rows.length ? <Table><TableHeader><TableRow><TableHead>From</TableHead><TableHead className="min-w-64">Reply</TableHead><TableHead>Understood as</TableHead><TableHead className="min-w-56">What happened</TableHead><TableHead>Now</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((m) => { const [label, tone] = INTENT[m.analysis?.intent] ?? ['Reading', 'neutral'] as const; return <TableRow key={m.id}>
          <TableCell><CompanyLink id={m.company_id} name={m.name} /><div className="text-xs text-muted-foreground">{m.pname}</div><When d={m.at} /></TableCell>
          <TableCell className="max-w-md text-[13px]"><p className="line-clamp-3">{m.body}</p></TableCell>
          <TableCell><Badge tone={tone}>{label}</Badge>{m.analysis?.confidence != null && <div className="mt-1 text-xs text-muted-foreground tnum">{Math.round(m.analysis.confidence * 100)}% sure</div>}</TableCell>
          <TableCell className="text-[13px]"><span className="flex items-start gap-1.5">{m.analysis?.human ? <Hand className="mt-0.5 size-3.5 shrink-0 text-destructive" /> : <Bot className="mt-0.5 size-3.5 shrink-0 text-primary" />}{m.analysis?.action ?? 'Being read now'}</span></TableCell>
          <TableCell><StatusBadge s={m.cstatus} /></TableCell></TableRow>; })}</TableBody></Table>
        : <Empty icon={InboxIcon} title="No replies yet">Replies to the agent's emails show up here within a few minutes.</Empty>}
    </Card>
    <Card>
      <CardHeader><div><CardTitle>Waiting on them</CardTitle><CardDescription>Follow-ups go out on their own: 3, 7 and 14 working days after the last email. After that, they come to you.</CardDescription></div></CardHeader>
      {waiting.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Status</TableHead><TableHead>Last email</TableHead><TableHead>Follow-ups sent</TableHead><TableHead>Paused until</TableHead></TableRow></TableHeader>
        <TableBody>{waiting.map((c) => <TableRow key={c.id}><TableCell><CompanyLink id={c.id} name={c.name} /></TableCell><TableCell><StatusBadge s={c.status} /></TableCell><TableCell>{c.last && <When d={c.last} />}</TableCell><TableCell className="tnum">{c.follow_ups ?? 0}</TableCell><TableCell>{c.snooze_until ? <When d={c.snooze_until} /> : <span className="text-xs text-muted-foreground">Not paused</span>}</TableCell></TableRow>)}</TableBody></Table>
        : <Empty icon={InboxIcon} title="Nobody is being waited on" />}
    </Card>
  </>;
}
