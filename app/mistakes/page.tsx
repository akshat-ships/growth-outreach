import Link from 'next/link';
import { CheckCircle2, CircleDot, RotateCcw } from 'lucide-react';
import { getMeta, one, q } from '@/lib/db';
import { isDemo, keys } from '@/lib/config';
import { advice, isServiceKind, KIND_DOES, KIND_NAME, type Incident, type Kind } from '@/lib/errors';
import { AGENTS } from '@/lib/orchestrator';
import { MISTAKE_NAME, MISTAKE_USE, type MistakeKind } from '@/lib/agents/mistakes';
import { fixError, retryError } from '../actions';
import { Submit } from '@/components/app/client';
import { CompanyLink, Empty, PageHeader, when, When } from '@/components/app/bits';
import { Badge, type Tone } from '@/components/ui/badge';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Errors' };
const TONE: Record<Kind, Tone> = { connection: 'danger', limit: 'warning', outage: 'warning', data: 'neutral', unexpected: 'danger' };
const HOW = { itself: ['Fixed itself', 'success'], you: ['You fixed it', 'info'], quiet: ["Didn't come back", 'neutral'] } as const;
const KINDS = (Object.keys(MISTAKE_NAME) as MistakeKind[]).filter((k) => k !== 'failed_step'); // technical failures have their own tab
const span = (s: number | null) => (s == null ? 'None yet' : s < 90 ? `${Math.round(s)} sec` : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} hr` : `${Math.round(s / 86400)} days`);
const step = (t: string) => AGENTS[t]?.agent ?? ({ 'web.search': 'Web search', 'app.action': 'App', 'app.wake': 'Wake-up', 'github.start': 'GitHub' } as Record<string, string>)[t] ?? 'App';

export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; kind?: string }> }) {
  const sp = await searchParams, calls = sp.view === 'calls' || !!sp.kind;
  const [n, c] = await Promise.all([one<{ n: number }>(`select count(*)::int n from incidents where status='open'`), one<{ n: number }>(`select count(*)::int n from mistakes where kind <> 'failed_step' and at > now() - interval '7 days'`)]);
  const tab = (href: string, label: string, k: number, on: boolean) => <Link href={href} aria-current={on ? 'page' : undefined} className={cn('-mb-px border-b-2 px-1 pb-2.5 text-sm font-semibold transition-colors', on ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{label} <span className="tnum font-medium text-muted-foreground">{k}</span></Link>;
  return <>
    <PageHeader title="Errors">Everything that goes wrong, what the engine does about it, and what fixed it.</PageHeader>
    <nav aria-label="Kind of error" className="mb-6 flex gap-6 border-b border-border">{tab('/mistakes', 'System errors', n!.n, !calls)}{tab('/mistakes?view=calls', 'Wrong calls', c!.n, calls)}</nav>
    {calls ? <Calls k={sp.kind} /> : <System />}
  </>;
}

async function System() {
  const [w, rows, past, beat, scrape] = await Promise.all([
    one<{ errors: number; itself: number; you: number; quiet: number; took: number | null }>(`select count(*) filter (where outcome in ('retrying','waiting','gave_up','skipped','handed'))::int errors, count(*) filter (where outcome='resolved_itself')::int itself,
      count(*) filter (where outcome='resolved_you')::int you, count(*) filter (where outcome='resolved_quiet')::int quiet, percentile_cont(0.5) within group (order by took_seconds) filter (where outcome in ('resolved_itself','resolved_you')) took from incident_events where at > now() - interval '7 days'`),
    q<Incident & { waiting: number; companies: { id: number; name: string }[] }>(`select i.*, (select count(*)::int from tasks t where t.incident_id=i.id and t.status in ('blocked','queued')) waiting,
      coalesce((select jsonb_agg(distinct jsonb_build_object('id', c.id, 'name', c.name)) from incident_events e join companies c on c.id=e.company_id where e.incident_id=i.id and e.at >= i.opened_at), '[]') companies
      from incidents i where i.status='open' order by i.last_at desc`),
    q<Incident & { took: number | null }>(`select i.*, extract(epoch from i.resolved_at - i.opened_at)::float took from incidents i where i.status='resolved' order by i.resolved_at desc limit 50`),
    getMeta<number>('beat:agent'), getMeta<number>('beat:scrape')]);
  const closed = w!.itself + w!.you, stats: [string, string, string][] = [
    ['Open now', String(rows.length), rows.length ? 'Listed below' : 'Everything is working'], ['Errors this week', String(w!.errors), 'Every time a step hit a problem'],
    ['Fixed without you', closed ? `${Math.round((w!.itself / closed) * 100)}%` : 'None yet', closed ? `${w!.itself} of ${closed} problems this week` : 'No problems closed this week'], ['Typical time to fix', span(w!.took), 'From the first error to working again']];
  const late = !!beat && Date.now() - beat > 3 * 3_600_000;
  return <>
    <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">{stats.map(([t, v, h]) => <div key={t} className="bg-card p-4"><dt className="text-[13px] text-muted-foreground">{t}</dt><dd className="mt-1 text-2xl font-bold tnum">{v}</dd><dd className="mt-1 text-xs text-muted-foreground">{h}</dd></div>)}</dl>
    {!isDemo() && <p className="mb-6 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-muted-foreground">
      <span className={late ? 'font-semibold text-destructive' : ''}>{beat ? `Agent last woken ${when(new Date(beat))}` : keys.cron() ? 'The agent has not been woken by GitHub yet' : 'CRON_SECRET is not set, so nothing wakes the agent'}{late && '. Check the Agent workflow on GitHub'}</span>
      <span>{scrape ? `Scraper last ran ${when(new Date(scrape))}` : 'The scraper has not run yet'}</span></p>}
    <Card className="mb-6">
      <CardHeader><div><CardTitle>Open problems</CardTitle><CardDescription>One entry per cause, however many steps it stopped.</CardDescription></div></CardHeader>
      {rows.length ? <ul className="divide-y divide-border">{rows.map((i) => <li key={i.id} id={`e${i.id}`} className="grid gap-3 px-4 py-4 target:bg-primary-soft/40">
        <div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{i.title}</h3><Badge tone={TONE[i.kind]}>{KIND_NAME[i.kind]}</Badge>{i.opens > 1 && <Badge tone="outline">Came back {i.opens - 1} {i.opens === 2 ? 'time' : 'times'}</Badge>}<When d={i.last_at} className="ml-auto" /></div>
          <p className="mt-1 break-words text-[13px] text-muted-foreground">{i.message}</p></div>
        <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-semibold">What the engine is doing</dt><dd>{state(i)}</dd>
          <dt className="font-semibold">What you can do</dt><dd>{advice(i.kind, i.service)}</dd>
          {i.fix_note && <><dt className="font-semibold">What fixed it last time</dt><dd>{i.fix_note}</dd></>}
          <dt className="font-semibold">Where</dt><dd>{[...new Set(i.steps.map(step))].join(', ')}, {i.count} {i.count === 1 ? 'time' : 'times'} since {when(i.first_at)}{i.companies.length > 0 && <>. {i.companies.slice(0, 4).map((c, k) => <span key={c.id}>{k > 0 && ', '}<CompanyLink id={c.id} name={c.name} /></span>)}{i.companies.length > 4 && ` and ${i.companies.length - 4} more`}</>}</dd>
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <form action={retryError}><input type="hidden" name="incident" value={i.id} /><Submit size="sm" pendingText="Trying"><RotateCcw />Try now</Submit></form>
          <form action={fixError} className="flex min-w-0 flex-1 flex-wrap items-center gap-2"><input type="hidden" name="incident" value={i.id} /><Input name="note" aria-label="What fixed it" maxLength={300} placeholder="What fixed it? Shown if it comes back" className="h-8 max-w-sm text-[13px]" /><Submit size="sm" variant="outline">Mark as fixed</Submit></form>
        </div></li>)}</ul>
        : <Empty icon={CheckCircle2} title="Nothing is broken">If a service fails, the work waits here and carries on by itself once the service is back.</Empty>}
    </Card>
    <Card className="mb-6">
      <CardHeader><div><CardTitle>Fixed</CardTitle><CardDescription>If one of these comes back, it reopens with its history and your note.</CardDescription></div></CardHeader>
      {past.length ? <Table><TableHeader><TableRow><TableHead className="min-w-56">Problem</TableHead><TableHead>How it ended</TableHead><TableHead>Lasted</TableHead><TableHead>Times</TableHead><TableHead className="min-w-40">Note</TableHead><TableHead>When</TableHead></TableRow></TableHeader>
        <TableBody>{past.map((i) => <TableRow key={i.id}><TableCell><div className="font-medium">{i.title}</div><div className="line-clamp-2 max-w-md text-xs text-muted-foreground">{i.message}</div></TableCell><TableCell><Badge tone={HOW[i.resolution!][1]}>{HOW[i.resolution!][0]}</Badge></TableCell>
          <TableCell className="whitespace-nowrap tnum">{i.resolution === 'quiet' ? 'Unknown' : span(i.took)}</TableCell><TableCell className="tnum">{i.count}</TableCell><TableCell className="text-[13px] text-muted-foreground">{i.fix_note ?? 'None'}</TableCell><TableCell><When d={i.resolved_at!} /></TableCell></TableRow>)}</TableBody></Table>
        : <Empty icon={CheckCircle2} title="Nothing fixed yet" />}
    </Card>
    <Card><CardHeader><div><CardTitle>How each kind is handled</CardTitle></div></CardHeader><dl className="divide-y divide-border">{(Object.keys(KIND_NAME) as Kind[]).map((k) => <div key={k} className="grid gap-1 px-4 py-2.5 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)]"><dt><Badge tone={TONE[k]}>{KIND_NAME[k]}</Badge></dt><dd className="text-muted-foreground">{KIND_DOES[k]}</dd></div>)}</dl></Card>
  </>;
}
function state(i: Incident & { waiting: number }) {
  const w = i.waiting ? `${i.waiting} ${i.waiting === 1 ? 'step is' : 'steps are'} waiting. ` : '';
  if (isServiceKind(i.kind)) return i.hold_until && +new Date(i.hold_until) > Date.now() ? `${w}Trying again by itself after ${when(i.hold_until)}.` : i.waiting ? `${w}Trying again now.` : 'It carried on without it, and closes this once the service answers.';
  return i.waiting ? 'Trying again now.' : 'Stopped. Repeating it would fail the same way.';
}

async function Calls({ k }: { k?: string }) {
  const kind = KINDS.find((x) => x === k) ?? null;
  const [counts, rows] = await Promise.all([
    q<{ kind: MistakeKind; n: number; week: number }>(`select kind, count(*)::int n, count(*) filter (where at > now() - interval '7 days')::int week from mistakes group by kind`),
    q(`select m.*, c.name from mistakes m left join companies c on c.id=m.company_id where m.kind <> 'failed_step' and ($1::text is null or m.kind=$1) order by m.at desc limit 200`, [kind])]);
  return <>
    <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{KINDS.map((x) => { const c = counts.find((r) => r.kind === x); return <Link key={x} href={kind === x ? '/mistakes?view=calls' : `/mistakes?kind=${x}`}
      className={cn('rounded-lg border bg-card p-4 transition-colors hover:border-primary/40', kind === x ? 'border-primary bg-primary-soft/40' : 'border-border')}>
      <div className="flex items-baseline justify-between"><span className="text-[13px] font-semibold">{MISTAKE_NAME[x]}</span><span className="text-xl font-bold tnum">{c?.n ?? 0}</span></div>
      <p className="mt-1 text-xs text-muted-foreground">{c?.week ? `${c.week} this week. ` : ''}{MISTAKE_USE[x]}</p></Link>; })}</div>
    <Card><CardHeader><div><CardTitle>{kind ? MISTAKE_NAME[kind] : 'All wrong calls'}</CardTitle><CardDescription>Newest first.</CardDescription></div></CardHeader>
      {rows.length ? <ul className="divide-y divide-border">{rows.map((m) => <li key={m.id} className="grid gap-1 px-4 py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-2"><Badge tone={m.kind === 'escalation' ? 'warning' : 'danger'}>{MISTAKE_NAME[m.kind as MistakeKind]}</Badge>{m.company_id && <CompanyLink id={m.company_id} name={m.name} />}<span className="ml-auto"><When d={m.at} /></span></div>
        <p className="font-medium">{m.summary}</p>{m.detail && <p className="whitespace-pre-line text-muted-foreground">{m.detail}</p>}{m.learned && <p className="text-xs text-primary">Learned: {m.learned}</p>}</li>)}</ul>
        : <Empty icon={CircleDot} title="No wrong calls yet">Rejected drafts, wrong contacts, bounces, negative replies and escalations are recorded here.</Empty>}</Card>
  </>;
}
