import Link from 'next/link';
import { ClipboardCheck } from 'lucide-react';
import { one, q } from '@/lib/db';
import { settings } from '@/lib/settings';
import { costs, disagreements, inr } from '@/lib/stats';
import { fmtSlot } from '@/lib/rules/slots';
import { savePrices, saveCheck } from '../actions';
import { Submit } from '@/components/app/client';
import { CompanyLink, Empty, Out, PageHeader, when } from '@/components/app/bits';
import { ScoreChart } from '@/components/app/score-chart';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Proof' };
const FIT = { qualify: 'Fit', review: 'Not sure', drop: 'Not a fit' } as const;
type Fit = keyof typeof FIT;
const Big = ({ children, sub }: { children: React.ReactNode; sub: React.ReactNode }) => <><div className="text-[28px] font-bold leading-tight tnum">{children}</div><p className="mt-1 text-[13px] text-muted-foreground">{sub}</p></>;

export default async function Proof() {
  const s = await settings();
  const [rows, dis, cost, g, held, meet] = await Promise.all([
    q(`select c.id, c.name, c.domain, c.website, c.description, c.category, c.stage, c.stage2->>'verdict' verdict, (c.stage2->>'total')::float total, k.page_ok, k.fit from companies c left join checks k on k.company_id=c.id
       where c.status not in ('discovered','researching') order by c.created_at desc, c.id desc limit 60`),
    disagreements(), costs(s),
    one<{ bad: number; held: number; changed: number; rejected: number; reviewed: number }>(`select (select count(*)::int from contacts where email_status='invalid') bad, (select count(*)::int from mistakes where kind='guardrail') held,
      (select count(*)::int from corrections where outcome='edited') changed, (select count(*)::int from corrections where outcome='rejected') rejected, (select count(*)::int from corrections) reviewed`),
    q(`select m.summary, m.at from mistakes m where m.kind in ('guardrail','bounce','rejected_draft') order by m.at desc limit 4`),
    one(`select m.start_at, m.simulated, c.name from meetings m join companies c on c.id=m.company_id where m.status='booked' order by m.created_at desc limit 1`),
  ]);
  const pages = rows.filter((r) => r.page_ok != null), right = pages.filter((r) => r.page_ok).length;
  const judged = rows.filter((r) => r.fit && r.verdict), agree = judged.filter((r) => r.fit === r.verdict).length;
  return <>
    <PageHeader title="Proof">Four things to show on demo day, each counted from what happened. Answer the questions at the bottom for about 20 companies to fill in the first two.</PageHeader>
    <div className="mb-6 grid gap-4 md:grid-cols-2">
      <Card><CardHeader><CardTitle>Scraper accuracy</CardTitle></CardHeader><CardContent>{pages.length ? <Big sub="companies where you confirmed the right website and a correct description.">{right} of {pages.length}</Big> : <Big sub="Mark a few companies below to start the count.">Not checked yet</Big>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Scoring alignment</CardTitle></CardHeader><CardContent>{judged.length ? <Big sub="companies where the engine's score agreed with your own judgment, given before you saw it.">{agree} of {judged.length}</Big> : <Big sub="Give your own judgment below. The engine's score stays hidden until you do.">Not checked yet</Big>}</CardContent></Card>
      <Card className="self-start"><CardHeader><CardTitle>Guardrails</CardTitle></CardHeader><CardContent className="grid gap-3 text-[13px]">
        <ul className="grid gap-1.5">{[[g!.changed + g!.rejected, `of ${g!.reviewed} first emails changed or rejected by you before sending`], [g!.held, 'agent emails held by a rule before sending'], [g!.bad, 'invalid addresses caught and blocked']].map(([n, t]) => <li key={t} className="flex items-baseline gap-2"><b className="w-7 text-right text-base tnum">{n}</b><span>{t}</span></li>)}</ul>
        <p>{meet ? <>Last call booked by the agent: <b>{meet.name}</b>, {fmtSlot(meet.start_at)}{meet.simulated && ' (simulated)'}.</> : 'No call booked yet.'}</p>
        {held.length > 0 && <ul className="grid gap-1 border-t border-border pt-3 text-muted-foreground">{held.map((h, i) => <li key={i}>{h.summary} <span className="whitespace-nowrap text-xs tnum">{when(h.at)}</span></li>)}</ul>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Learning and cost</CardTitle></CardHeader><CardContent className="grid gap-4">
        <div>{dis.average == null ? <p className="text-[13px] text-muted-foreground">The disagreement score starts with your first review.</p> : <>
          {dis.early != null ? <Big sub={`average disagreement, your first ${dis.half} drafts against your latest ${dis.half}. Lower means drafts need less changing.`}>{dis.early} to {dis.late}</Big> : <Big sub={`average disagreement over ${dis.all.length}. A trend needs at least 4 reviewed drafts.`}>{dis.average} of 100</Big>}
          <div className="mt-3 max-w-md"><ScoreChart points={dis.all} line={s.flagAbove} /></div></>}</div>
        <div className="border-t border-border pt-4 text-[13px]">
          {cost.last ? <Big sub={<>of AI for the last booked call, {cost.last.name}, from research to invite.</>}>{cost.last.cost == null ? `${Math.round(cost.last.tokens).toLocaleString('en-IN')} tokens` : inr(cost.last.cost)}</Big> : <p className="text-muted-foreground">The cost of a booked call appears once a company found from now on books one.</p>}
          <p className="mt-2 text-muted-foreground">{cost.calls ? <>All AI so far: {cost.total == null ? '' : `${inr(cost.total)}, `}{Math.round(cost.tokens).toLocaleString('en-IN')} tokens in {cost.calls} calls, counted since {when(cost.since!)}. Search and Hunter credits are not included.</> : 'No AI calls counted yet.'}</p>
          <form action={savePrices} className="mt-3 flex flex-wrap items-end gap-3"><Field label="₹ per million input tokens" className="w-52"><Input name="priceIn" type="number" step="any" min={0} defaultValue={s.priceIn || ''} required /></Field><Field label="₹ per million output tokens" className="w-52"><Input name="priceOut" type="number" step="any" min={0} defaultValue={s.priceOut || ''} required /></Field><Submit variant="outline">Save prices</Submit></form>
        </div></CardContent></Card>
    </div>
    <Card><CardHeader><div><CardTitle>Your checks</CardTitle><CardDescription>Open the website, then answer. To reach 20, paste more websites in <Link href="/discovery" className="underline">Discovery</Link>.</CardDescription></div></CardHeader>
      {rows.length ? <Table className="text-[13px]"><TableHeader><TableRow><TableHead>What the scraper found</TableHead><TableHead>Right website and description?</TableHead><TableHead>Would you sell to them?</TableHead><TableHead>Engine</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((r) => <TableRow key={r.id}>
          <TableCell className="min-w-72 max-w-md"><CompanyLink id={r.id} name={r.name} /> <Out href={r.website} className="text-xs text-primary">{r.domain}</Out><div className="text-xs text-muted-foreground">{[r.stage, r.category].filter(Boolean).join(', ')}</div><div>{r.description ?? 'No description found'}</div></TableCell>
          <TableCell><form action={saveCheck} className="flex gap-1.5"><input type="hidden" name="company" value={r.id} />{([['yes', 'Yes', true], ['no', 'No', false]] as const).map(([v, t, b]) => <Submit key={v} size="sm" name="page" value={v} variant={r.page_ok === b ? 'default' : 'outline'} aria-pressed={r.page_ok === b}>{t}</Submit>)}</form></TableCell>
          <TableCell><form action={saveCheck} className="flex gap-1.5"><input type="hidden" name="company" value={r.id} />{(Object.keys(FIT) as Fit[]).map((v) => <Submit key={v} size="sm" name="fit" value={v} variant={r.fit === v ? 'default' : 'outline'} aria-pressed={r.fit === v}>{FIT[v]}</Submit>)}</form></TableCell>
          <TableCell className="whitespace-nowrap">{!r.verdict ? <span className="text-muted-foreground">Not scored</span> : !r.fit ? <span className="text-muted-foreground">Answer first</span> : <><Badge tone={r.fit === r.verdict ? 'success' : 'danger'}>{r.fit === r.verdict ? 'Agrees' : 'Disagrees'}</Badge><div className="mt-1 text-xs text-muted-foreground tnum">{FIT[r.verdict as Fit]}, {Math.round(r.total)} of 100</div></>}</TableCell></TableRow>)}</TableBody></Table>
        : <Empty icon={ClipboardCheck} title="No companies researched yet">Run Discovery first.</Empty>}</Card>
  </>;
}
