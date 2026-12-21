import { Database } from 'lucide-react';
import { q } from '@/lib/db';
import { keys } from '@/lib/config';
import { hubspotFields } from '../actions';
import { Submit } from '@/components/app/client';
import { CompanyLink, Empty, PageHeader, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'CRM sync' };
const ST = { synced: ['Synced', 'success'], simulated: ['Simulated', 'outline'], failed: ['Failed', 'danger'] } as const;
export default async function Crm() {
  const [rows, c] = await Promise.all([q(`select l.*, c.name from crm_log l join companies c on c.id=l.company_id order by l.at desc limit 300`),
    q<{ state: keyof typeof ST; n: number }>('select state, count(*)::int n from crm_log group by state')]);
  const on = !!keys.hubspot();
  return <>
    <PageHeader title="CRM sync" actions={on && <form action={hubspotFields}><Submit variant="outline" size="sm">Add Growth Engine fields to HubSpot</Submit></form>}>
      {on ? 'HubSpot is the record. Every status change, email, reply and meeting is written there once, and never duplicated.' : 'HubSpot is not connected, so updates are recorded here only. Add HUBSPOT_TOKEN to sync them.'}</PageHeader>
    <div className="mb-6 flex flex-wrap gap-2">{(Object.keys(ST) as (keyof typeof ST)[]).map((k) => <Badge key={k} tone={ST[k][1]}>{ST[k][0]}: {c.find((x) => x.state === k)?.n ?? 0}</Badge>)}</div>
    <Card><CardHeader><div><CardTitle>Updates</CardTitle><CardDescription>Newest first.</CardDescription></div></CardHeader>
      {rows.length ? <Table><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Update</TableHead><TableHead>State</TableHead><TableHead>When</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((r) => <TableRow key={r.id}><TableCell><CompanyLink id={r.company_id} name={r.name} /></TableCell><TableCell className="text-[13px]">{r.summary}{r.error && <div className="text-xs text-destructive">{r.error}</div>}</TableCell>
          <TableCell><Badge tone={ST[r.state as keyof typeof ST][1]}>{ST[r.state as keyof typeof ST][0]}</Badge></TableCell><TableCell><When d={r.at} /></TableCell></TableRow>)}</TableBody></Table>
        : <Empty icon={Database} title="Nothing synced yet">Updates appear once a company is qualified.</Empty>}</Card>
  </>;
}
