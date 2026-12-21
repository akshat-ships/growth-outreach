import { Brain } from 'lucide-react';
import { q } from '@/lib/db';
import { settings } from '@/lib/settings';
import { disagreement } from '@/lib/agents/learning';
import { editRule, forgetCorrection } from '../actions';
import { Submit } from '@/components/app/client';
import { CompanyLink, Empty, PageHeader, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Learning' };
const OUT = { approved: 'success', edited: 'info', rejected: 'danger' } as const;
export default async function Learning() {
  const [d, gaps, corr, rules, s] = await Promise.all([disagreement(),
    q<{ captured: number; reused: number; replied: number; sent: number }>(`select (select count(*)::int from corrections) captured,
      (select count(*)::int from messages where kind='intro' and jsonb_array_length(coalesce(facts->'examples','[]'))>0) reused,
      (select count(*)::int from corrections where reply is not null) replied, (select count(*)::int from messages where kind='intro' and status='sent') sent`),
    q(`select x.*, c.name from corrections x join companies c on c.id=x.company_id order by x.at desc limit 100`), q('select * from rules order by kind, id'), settings()]);
  const g = gaps[0], segs = [...new Set(d.map((r) => r.segment))], weeks = [...new Set(d.map((r) => r.week))].slice(-6);
  return <>
    <PageHeader title="Learning">Every first email you approve, edit or reject becomes a correction. The next draft for a similar company and role is shown the closest five.</PageHeader>
    <div className="mb-6 grid gap-3 sm:grid-cols-3">
      {[['Corrections captured', g.captured, 'Each review is stored with its situation and your reason.'], ['Drafts that used them', g.reused, 'First emails written with past corrections in front of them.'], ['Linked to a reply', `${g.replied} of ${g.sent}`, 'Corrections that now know whether the email got a yes or a no.']].map(([t, n, h]) =>
        <Card key={t as string} className="p-4"><div className="text-xs font-semibold text-muted-foreground">{t}</div><div className="mt-1 text-2xl font-bold tnum">{n}</div><p className="mt-1 text-xs text-muted-foreground">{h}</p></Card>)}
    </div>
    <Card className="mb-6"><CardHeader><div><CardTitle>Disagreement score</CardTitle><CardDescription>How much you change the drafts, 0 to 100, by contact role and week. Lower is better. Shown after {s.minDrafts} drafts in a group, flagged above {s.flagAbove}.</CardDescription></div></CardHeader>
      {segs.length ? <Table><TableHeader><TableRow><TableHead>Contact role</TableHead>{weeks.map((w) => <TableHead key={w} className="text-right">Week of {w.slice(5)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{segs.map((sg) => <TableRow key={sg}><TableCell className="font-medium">{sg}</TableCell>{weeks.map((w) => { const r = d.find((x) => x.segment === sg && x.week === w); return <TableCell key={w} className="text-right tnum">
          {!r ? <span className="text-muted-foreground">·</span> : !r.shown ? <span className="text-xs text-muted-foreground">{r.n} of {s.minDrafts}</span> : <span className={r.flagged ? 'font-semibold text-destructive' : ''}>{r.score}<span className="block text-[11px] font-normal text-muted-foreground">{r.edited}% changed, {r.rejected}% rejected</span></span>}</TableCell>; })}</TableRow>)}</TableBody></Table>
        : <Empty icon={Brain} title="No reviews yet">Approve, edit or reject a first email in Review to start the score.</Empty>}</Card>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
      <Card><CardHeader><div><CardTitle>Corrections library</CardTitle><CardDescription>What drafts learn from. Forget one if it taught the wrong thing.</CardDescription></div></CardHeader>
        {corr.length ? <ul className="divide-y divide-border">{corr.map((x) => <li key={x.id} className="grid gap-1.5 px-4 py-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2"><Badge tone={OUT[x.outcome as keyof typeof OUT]}>{x.outcome}</Badge>{x.reply && <Badge tone={x.reply === 'positive' ? 'success' : 'neutral'}>{x.reply === 'positive' ? 'Got a yes' : 'Got a no'}</Badge>}<CompanyLink id={x.company_id} name={x.name} /><span className="text-xs text-muted-foreground">{x.segment}</span><span className="ml-auto"><When d={x.at} /></span></div>
          <p>{x.why || <span className="text-muted-foreground">Approved as written.</span>}</p><p className="text-xs text-muted-foreground">{x.situation}</p>
          <form action={forgetCorrection}><input type="hidden" name="id" value={x.id} /><Submit size="sm" variant="ghost" confirm="Forget this correction? Future drafts won't see it.">Forget</Submit></form></li>)}</ul>
          : <Empty icon={Brain} title="Nothing captured yet" />}</Card>
      <Card className="self-start"><CardHeader><div><CardTitle>Fixed rules</CardTitle><CardDescription>Hold for every draft. Never learned, only set here.</CardDescription></div></CardHeader>
        <ul className="divide-y divide-border">{rules.map((r) => <li key={r.id} className="flex items-start gap-2 px-4 py-2.5 text-[13px]"><Badge tone={r.kind === 'avoid' ? 'warning' : 'info'}>{r.kind === 'avoid' ? 'Avoid' : 'Do'}</Badge>
          <span className={`flex-1 ${r.on_ ? '' : 'text-muted-foreground line-through'}`}>{r.text}</span>
          <form action={editRule} className="flex gap-1"><input type="hidden" name="id" value={r.id} /><Submit size="sm" variant="ghost" name="do" value="toggle">{r.on_ ? 'Turn off' : 'Turn on'}</Submit>{r.origin === 'manual' && <Submit size="sm" variant="ghost" name="do" value="delete" confirm="Delete this rule?">Delete</Submit>}</form></li>)}</ul>
        <CardContent className="border-t border-border"><form action={editRule} className="grid gap-2"><input type="hidden" name="do" value="add" />
          <div className="flex gap-2"><Select name="kind" aria-label="Rule type" className="w-28"><option value="instruction">Do</option><option value="avoid">Avoid</option></Select><Input name="text" aria-label="Rule" required maxLength={200} placeholder="Mention their latest round" /></div>
          <div><Submit size="sm" variant="outline">Add rule</Submit></div></form></CardContent></Card>
    </div>
  </>;
}
