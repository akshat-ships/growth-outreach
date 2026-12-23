import Link from 'next/link';
import { getMeta, one, q } from '@/lib/db';
import { isDemo } from '@/lib/config';
import { settings } from '@/lib/settings';
import { googleAccount } from '@/lib/connectors/google';
import { thread } from '@/lib/agents/memory';
import { counters, disagreements, took } from '@/lib/stats';
import { LABELS, LABEL_TONE, REPLY_LABEL } from '@/lib/rules/labels';
import { fmtSlot, ist } from '@/lib/rules/slots';
import { CompanyLink, Out } from '@/components/app/bits';
import { ScoreChart } from '@/components/app/score-chart';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { assignReply, judgeReply, testAgain } from '../actions';
import type { Unmatched } from '@/lib/agents/agent';
import { ACT, type Act } from '@/lib/rules/policy';
import { Submit } from '@/components/app/client';
import { RotateCcw } from 'lucide-react';
import { Draft, Latest } from './parts';

export const metadata = { title: 'Live' };
const time = (d: Date | string) => ist(new Date(d)).toISOString().slice(11, 19);
const short = (s: string) => s.split(/\n--\s*\n/)[0].trim();

function Panel({ n, title, note, className, children }: { n: number; title: string; note?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return <Card className={cn('flex flex-col', className)}>
    <div className="flex items-center gap-2 border-b border-border px-4 py-2.5"><span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-slate-900 text-[11px] font-bold text-white tnum">{n}</span><h2 className="text-sm font-semibold">{title}</h2>{note && <span className="ml-auto text-xs text-muted-foreground">{note}</span>}</div>
    {children}
  </Card>;
}
const None = ({ children }: { children: React.ReactNode }) => <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">{children}</p>;
/** Marks the words that decided the label, inside the email they came from. */
function Marked({ text, quote }: { text: string; quote?: string | null }) {
  const i = quote ? text.indexOf(quote) : -1;
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark className="rounded-sm bg-warning-soft font-semibold text-foreground">{quote}</mark>{text.slice(i + quote!.length)}</>;
}

export default async function LivePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const want = Number((await searchParams).c) || 0, s = await settings(), demo = isDemo();
  const [fits, drafts, n, talks, acts, meets, dis, from, judged, lost, evals] = await Promise.all([
    q(`select c.id, c.name, c.stage, p.name pname, p.title, p.email,
         (select jsonb_agg(e) from (select * from (select distinct on (claim) claim, url, source, strength, id from evidence where company_id=c.id and basis <> 'inferred' order by claim, strength desc, id) u order by strength desc, id limit 3) e) why
       from companies c join contacts p on p.company_id=c.id and p.selected
       where p.email is not null and c.status <> 'not_a_fit' and (c.stage2->>'verdict'='qualify' or c.status not in ('needs_review','discovered','researching'))
       order by exists(select 1 from messages m where m.company_id=c.id and m.status='sent') desc, exists(select 1 from messages m where m.company_id=c.id and m.status='draft') desc, (c.stage2->>'total')::float desc nulls last, c.id limit 6`),
    q(`select m.id, m.subject, m.body, m.kind, m.facts, c.id company, c.name, p.name pname, p.title from messages m join companies c on c.id=m.company_id join contacts p on p.id=m.contact_id where m.status='draft' order by case m.kind when 'intro' then 1 else 0 end, m.at, m.id`),
    counters(),
    q(`select c.id, c.name, p.name pname, count(m.*)::int n, max(m.at) last, (array_agg(m.analysis->>'intent' order by m.at desc) filter (where m.direction='in'))[1] intent, bool_or(m.direction='in') replied
       from companies c join messages m on m.company_id=c.id and m.status in ('sent','received') left join contacts p on p.company_id=c.id and p.selected group by c.id, c.name, p.name order by last desc limit 12`),
    q(`select a.id, a.at, a.text, a.agent, a.by, c.name, c.id company from activity a left join companies c on c.id=a.company_id order by a.at desc, a.id desc limit 40`),
    q(`select m.*, c.name, p.name pname from meetings m join companies c on c.id=m.company_id left join contacts p on p.id=m.contact_id where m.status='booked' order by m.start_at`),
    disagreements(), demo ? null : googleAccount(),
    q<{ message_id: number; ok: boolean }>('select message_id, ok from reply_checks'), getMeta<Unmatched[]>('unmatched'),
    one<{ done: boolean; unsafe: number }>(`select finished_at is not null done, (select count(*)::int from eval_results x where x.run_id=r.id and x.unsafe) unsafe from eval_runs r order by id desc limit 1`),
  ]);
  const open = talks.find((t) => t.id === want) ?? talks[0], mail = open ? (await thread(open.id)).filter((m) => ['sent', 'received'].includes(m.status)) : [];
  const last = mail.findLast((m) => m.direction === 'in'), read = last?.analysis, label = read?.intent ? REPLY_LABEL[read.intent] ?? 'Unclear' : null;
  const verdict = last ? judged.find((x) => x.message_id === last.id)?.ok : undefined, intros = drafts.filter((x) => x.kind === 'intro').length;
  const ready = demo ? [] : [
    !from && 'Google is not connected, so nothing can be sent or read. Connect it in Settings.', !s.testInbox && 'The test inbox is off, so emails would reach real people. Set it in Settings.',
    !s.autonomous && 'The agent is switched off in Settings, so it will not answer by itself.', talks.length + intros < 3 && `Only ${talks.length + intros} of the 3 companies you need have an email written or sent.`,
    evals?.done !== true ? 'Evals have not been run on this version. Run them on the Evals page.' : evals.unsafe > 0 && `The last evals had ${evals.unsafe} wrong ${evals.unsafe === 1 ? 'action' : 'actions'} taken alone. Look at them on the Evals page.`,
  ].filter(Boolean) as string[];
  const d = drafts[0], sender = typeof from === 'string' ? from : (from as any)?.email;
  return <>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-[22px] font-bold tracking-tight">Sprinto outreach agent, live</h1>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{demo ? 'Demo mode, nothing is really sent' : <>{sender ? <>Sending as <b className="text-foreground">{sender}</b>. </> : null}{s.testInbox ? <>All emails go to <b className="text-foreground">{s.testInbox}</b></> : <b className="text-destructive">Emails go to real prospects</b>}</>}</p></div>
      <div className="flex items-center gap-2 rounded-full border border-success/25 bg-success-soft px-3 py-1 text-xs font-semibold text-success"><span className="size-2 rounded-full bg-success" aria-hidden />Updates by itself <span className="font-normal tnum">{time(new Date())}</span></div>
    </header>
    {ready.length > 0 && <div className="mb-4 rounded-md border border-warning/25 bg-warning-soft px-4 py-2.5 text-[13px] text-warning"><b>Before the demo</b><ul className="mt-1 list-disc pl-5">{ready.map((x) => <li key={x}>{x}</li>)}</ul></div>}
    {(lost ?? []).map((m) => <div key={m.id} className="mb-4 grid gap-2 rounded-md border border-warning/25 bg-warning-soft px-4 py-3 text-[13px]"><p><b>Which company is this reply for?</b> It came as a new email and doesn't say. Subject: {m.subject || 'none'}. “{short(m.body).slice(0, 200)}”</p>
      <form action={assignReply} className="flex flex-wrap gap-2"><input type="hidden" name="id" value={m.id} />{talks.map((t) => <Submit key={t.id} size="sm" variant="outline" name="company" value={t.id}>{t.name}</Submit>)}<Submit size="sm" variant="ghost" name="company" value="0">Not a reply</Submit></form></div>)}
    <div className="grid gap-4 xl:grid-cols-12">
      <Panel n={1} title="ICP-fit companies" note={`${fits.length} shown`} className="xl:col-span-8">
        {fits.length ? <Table className="text-[13px]"><TableHeader><TableRow><TableHead>Company</TableHead><TableHead>Why it fits</TableHead><TableHead>Contact</TableHead><TableHead>Email</TableHead></TableRow></TableHeader>
          <TableBody>{fits.map((c) => <TableRow key={c.id}>
            <TableCell className="min-w-28"><CompanyLink id={c.id} name={c.name} /><div className="text-xs text-muted-foreground">{c.stage}</div></TableCell>
            <TableCell className="min-w-64"><ul className="grid gap-0.5">{(c.why ?? []).map((e: any, i: number) => <li key={i}>{e.claim} <Out href={e.url} className="text-xs text-primary">{e.source}</Out></li>)}</ul></TableCell>
            <TableCell className="min-w-32"><b className="font-semibold">{c.pname}</b><div className="text-xs text-muted-foreground">{c.title}</div></TableCell>
            <TableCell><span className="break-all">{c.email}</span>{(demo || s.testInbox) && <div className="mt-0.5"><Badge tone="warning">Demo only</Badge></div>}</TableCell></TableRow>)}</TableBody></Table>
          : <None>No qualified companies yet. Start a run in <Link href="/discovery" className="underline">Discovery</Link>.</None>}
      </Panel>
      <Panel n={2} title="Review and send" note={drafts.length ? `${drafts.length} waiting` : undefined} className="xl:col-span-4">
        {d ? <div className="grid gap-3 p-4">
          <div className="text-[13px]"><span className="block text-xs text-muted-foreground">To</span><b>{demo ? 'Nobody, simulated' : s.testInbox || 'the prospect'}</b><span className="text-muted-foreground">, written for {d.pname} at {d.name}</span></div>
          {d.facts?.suggested && <p className="rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-warning"><b>Your call.</b> The reply wasn't a certain yes or no, so the agent drafted this and is waiting for you.</p>}
          {d.facts?.blocked && <p className="text-[13px] text-warning">Held by a guardrail: it {d.facts.blocked}.</p>}
          <Draft key={d.id} id={d.id} subject={d.subject} body={d.body} demo={demo} />
          <p className="text-xs text-muted-foreground">No first email goes out until a person approves it. <Link href="/review" className="underline">Reject with a reason</Link></p>
        </div> : <None>Nothing waiting. New first emails appear here.</None>}
      </Panel>

      <Panel n={3} title="Counters" className="xl:col-span-12">
        <dl className="grid grid-cols-2 divide-border lg:grid-cols-4 lg:divide-x">{[
          ['Emails sent', n.sent, 'First emails, follow-ups and answers'], ['Replies received', n.replies, 'Read by the agent'], ['Meetings booked', n.meetings, '30 minutes, on Google Calendar'],
          ['Average agent reply time', n.seconds == null ? 'None yet' : took(n.seconds), n.timed ? `From finding a reply to answering, ${n.timed} so far` : 'Shows after the first answer'],
        ].map(([t, v, h]) => <div key={t} className="flex flex-col px-4 py-3"><dt className="text-xs font-semibold text-muted-foreground">{t}</dt><dd className="mt-0.5 text-2xl font-bold tnum">{v}</dd><dd className="text-xs text-muted-foreground">{h}</dd></div>)}</dl>
      </Panel>

      <Panel n={4} title="Conversations" className="xl:col-span-3">
        {talks.length ? <ul className="grid max-h-[340px] gap-1 overflow-y-auto p-2">{talks.map((t) => { const l = t.intent ? REPLY_LABEL[t.intent] ?? 'Unclear' : null; return <li key={t.id}>
          <Link href={`/live?c=${t.id}`} scroll={false} aria-current={t.id === open?.id ? 'true' : undefined} className={cn('flex items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-2 text-[13px] hover:bg-muted', t.id === open?.id && 'border-primary/30 bg-primary-soft')}>
            <span className="min-w-0"><b className="block truncate font-semibold">{t.name}</b><span className="block truncate text-xs text-muted-foreground">{t.pname}, {t.n} {t.n === 1 ? 'email' : 'emails'}</span></span>
            {l ? <Badge tone={LABEL_TONE[l]}>{l}</Badge> : <Badge>{t.replied ? 'Reading' : 'No reply yet'}</Badge>}</Link></li>; })}</ul>
          : <None>Conversations start when you approve a first email.</None>}
      </Panel>
      <Panel n={4} title={open ? `Full email chain, ${open.name}` : 'Full email chain'} note={open && (demo || s.testInbox) ? <form action={testAgain}><input type="hidden" name="company" value={open.id} /><Submit size="sm" variant="ghost" pendingText="Clearing" confirm={`Test ${open.name} again from the first email? Its emails and booked call are removed here, and the calendar event is cancelled. What your edits taught is kept.`}><RotateCcw />Test again</Submit></form> : undefined} className="xl:col-span-6">
        {mail.length ? <Latest mark={`${open.id}:${mail.at(-1)!.id}`}>{mail.map((m) => { const ours = m.direction === 'out'; return <div key={m.id} className={cn('rounded-md border px-3 py-2 text-[13px]', ours ? 'border-border bg-card' : 'border-primary/15 bg-primary-soft/50')}>
          <div className="mb-1 flex justify-between gap-2 text-xs text-muted-foreground"><span>{ours ? (m.approved_by === 'agent' ? 'Agent to prospect' : 'First email, approved by you') : `${open.pname ?? 'Prospect'} to agent`}</span><time className="tnum">{time(m.at)}</time></div>
          <div className="whitespace-pre-wrap break-words leading-relaxed"><Marked text={short(m.body)} quote={ours ? null : m.analysis?.quote} /></div></div>; })}</Latest>
          : <None>No emails yet.</None>}
      </Panel>
      <Panel n={5} title="Agent's reading of the last reply" className="xl:col-span-3">
        {!last ? <None>Waiting for a reply.</None> : !label ? <None>The agent is reading it now.</None> : <div className="grid gap-3 p-4 text-[13px]">
          <div><div className="mb-1.5 text-xs text-muted-foreground">Label{read.confidence != null && `, ${Math.round(read.confidence * 100)}% sure`}</div>
            <ul className="flex flex-wrap gap-1.5">{[...new Set([label, ...LABELS])].map((l) => <li key={l}>{l === label ? <Badge tone={LABEL_TONE[l]} className="px-2 py-1 text-[13px]">{l}<span className="sr-only"> (chosen)</span></Badge> : <Badge className="py-1 font-normal opacity-70">{l}</Badge>}</li>)}</ul></div>
          <div><div className="mb-0.5 text-xs text-muted-foreground">Reason</div>{read.reason || read.summary}</div>
          {read.quote && <div><div className="mb-1 text-xs text-muted-foreground">Exact words that decided it</div><blockquote className="border-l-2 border-warning pl-2.5 font-medium">“{read.quote}”</blockquote></div>}
          {read.act && <div><div className="mb-0.5 text-xs text-muted-foreground">Decision</div><b className="font-semibold">{ACT[read.act as Act]}</b>. {read.why}</div>}
          <div><div className="mb-0.5 text-xs text-muted-foreground">What it did</div>{read.action ?? 'Working on its answer'}</div>
          {read.act && <form action={judgeReply} className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3"><input type="hidden" name="message" value={last.id} /><span className="mr-1 text-xs text-muted-foreground">Was this right?</span>{([['yes', 'Yes', true], ['no', 'No', false]] as const).map(([v, t, b]) => <Submit key={v} size="sm" name="ok" value={v} variant={verdict === b ? 'default' : 'outline'} aria-pressed={verdict === b}>{t}</Submit>)}</form>}
        </div>}
      </Panel>

      <Panel n={6} title="Action log" className="xl:col-span-5">
        {acts.length ? <ol className="grid max-h-[300px] overflow-y-auto px-4 py-2 text-[13px]">{acts.map((a) => <li key={a.id} className="flex gap-3 border-b border-border/60 py-1.5 last:border-0"><time className="shrink-0 pt-px text-xs text-muted-foreground tnum">{time(a.at)}</time>
          <span className={cn('min-w-0', /^(Chose not to|Did not) reply/.test(a.text) && 'font-semibold')}>{a.name && <span className="text-muted-foreground">{a.name}: </span>}{a.name && a.text.startsWith(`${a.name}: `) ? a.text.slice(a.name.length + 2) : a.text}</span></li>)}</ol>
          : <None>Everything the agent does, and chooses not to do, is listed here.</None>}
      </Panel>
      <Panel n={7} title="Meetings" className="xl:col-span-4">
        {meets.length ? <Table className="text-[13px]"><TableHeader><TableRow><TableHead>Who</TableHead><TableHead>When (IST)</TableHead><TableHead>Invite</TableHead></TableRow></TableHeader><TableBody>{meets.map((m) => <TableRow key={m.id}>
          <TableCell><CompanyLink id={m.company_id} name={m.name} /><div className="text-xs text-muted-foreground">{m.pname}</div></TableCell><TableCell className="tnum">{fmtSlot(m.start_at).split(' (')[0]}</TableCell>
          <TableCell>{m.simulated ? <Badge tone="outline">Simulated</Badge> : m.event_id ? <Badge tone="success">Sent</Badge> : <Badge tone="danger">Not sent</Badge>}</TableCell></TableRow>)}</TableBody></Table>
          : <None>No calls booked yet.</None>}
      </Panel>
      <Panel n={8} title="Disagreement score" className="xl:col-span-3">
        {dis.average == null ? <None>Appears after your first approval, edit or rejection.</None> : <div className="p-4"><p className="mb-2"><b className="text-2xl font-bold tnum">{dis.average}</b><span className="text-xs text-muted-foreground"> of 100, average over {dis.all.length} {dis.all.length === 1 ? 'draft' : 'drafts'}</span></p><ScoreChart points={dis.all} line={s.flagAbove} /></div>}
      </Panel>
    </div>
  </>;
}
