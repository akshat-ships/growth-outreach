import { notFound } from 'next/navigation';
import { Bot, Check, CircleDashed, FileSearch, History, MessagesSquare, RefreshCw, UserRound, X } from 'lucide-react';
import { one, q } from '@/lib/db';
import { isDemo } from '@/lib/config';
import { settings } from '@/lib/settings';
import { thread, type Company, type Contact } from '@/lib/agents/memory';
import { getState } from '@/lib/agents/agent';
import { MAX_FETCHES } from '@/lib/agents/research';
import { RUNGS } from '@/lib/rules/poc';
import { SIGNALS, SIGNAL_HELP, SIGNAL_NAME } from '@/lib/rules/stage2';
import type { Status } from "@/lib/rules/status";
import { fmtSlot } from '@/lib/rules/slots';
import { addContact, addEvidence, testAgain, cancelMeeting, decide, pickContact, rerun, simulateReply, writeReply } from '../../actions';
import { Submit } from '@/components/app/client';
import { Escalation, type ReviewRow } from '@/components/app/escalation';
import { Thread } from '@/components/app/thread';
import { Basis, Out, PageHeader, Score, SignalBars, StatusBadge, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const CHECK: Record<string, [string, 'success' | 'neutral' | 'danger' | 'warning']> = { found: ['Read', 'success'], nothing_found: ['Nothing found', 'neutral'], blocked: ['Blocked', 'danger'], not_connected: ['Not connected', 'warning'], error: ["Couldn't read", 'danger'] };
const VERDICT: Record<string, string> = { qualify: 'Qualifies', review: 'Needs your look', drop: 'Dropped' };
const EMAIL: Record<string, string> = { valid: 'Verified', accept_all: 'Domain accepts all, not confirmed', unknown: 'Not confirmed', entered: 'Entered by you', invalid: 'Bounced' };
const TRY = ['Sounds interesting, tell me more.', 'Maybe later. Does Sprinto cover SOC 2?', 'None of these work for me.', 'Could we do Thursday at 4 pm?', 'The second option works.', 'Do you support FedRAMP?', 'I am out of office until 4 January.', 'Not interested, thanks.'];

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const id = Number((await params).id), tab = (await searchParams).tab ?? 'overview';
  if (!Number.isInteger(id) || id < 1 || id > 2e9) notFound();
  const c = await one<Company>('select * from companies where id=$1', [id]); if (!c) notFound();
  const [ev, checks, people, msgs, history, src, reviews, meeting, draft, st, s] = await Promise.all([
    q('select * from evidence where company_id=$1 order by strength desc, id', [id]), q('select * from source_checks where company_id=$1 order by source', [id]),
    q<Contact>('select * from contacts where company_id=$1 order by selected desc, rank nulls last, name', [id]), thread(id), q('select * from activity where company_id=$1 order by id desc limit 100', [id]),
    q('select * from company_sources where company_id=$1 order by id', [id]), q<ReviewRow>('select * from reviews where company_id=$1 and resolved_at is null', [id]),
    one(`select * from meetings where company_id=$1 and status in ('agreed','booked')`, [id]), one(`select id from messages where company_id=$1 and status='draft'`, [id]), getState(id), settings()]);
  const s2 = c.stage2, f = c.facts ?? {}, sel = people.find((p) => p.selected), sent = msgs.some((m) => m.direction === 'out'), hid = <input type="hidden" name="company" value={id} />;
  const notes = [...(sel?.research?.priorities ?? []), ...(sel?.research?.updates ?? [])];
  return <>
    <PageHeader title={c.name} actions={<>
      <form action={rerun}>{hid}<Submit variant="outline" size="sm" pendingText="Queueing"><RefreshCw />Research again</Submit></form>
      {!sent && c.status !== 'not_a_fit' && <form action={decide}>{hid}<Submit variant="ghost" size="sm" name="do" value="not_fit">Not a fit</Submit></form>}
      {sent && (isDemo() || s.testInbox) && <form action={testAgain}>{hid}<Submit variant="outline" size="sm" pendingText="Clearing" confirm="Test this again from the first email? Its emails and booked call are removed here, and the calendar event is cancelled. What your edits taught is kept.">Test again</Submit></form>}
    </>}><Out href={c.website}>{c.domain}</Out>{c.description ? ` · ${c.description}` : ''}</PageHeader>

    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">Status</div><div className="mt-1.5"><StatusBadge s={c.status} /></div><p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{c.status_reason}</p></Card>
      <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">ICP score</div><div className="mt-2"><Score total={s2?.total} qualifyAt={s.qualifyAt} reviewAt={s.reviewAt} wide /></div><p className="mt-1.5 text-xs text-muted-foreground">{s2 ? VERDICT[s2.verdict] : 'Not scored yet'}</p></Card>
      <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">Contact</div><div className="mt-1 truncate text-sm font-semibold">{sel?.name ?? 'Not chosen'}</div><p className="truncate text-xs text-muted-foreground">{sel?.title ?? '·'}</p></Card>
      <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">Meeting</div><div className="mt-1 text-sm font-semibold">{meeting ? fmtSlot(meeting.start_at).split(' (')[0] : 'Not booked'}</div><p className="text-xs text-muted-foreground">{meeting ? (meeting.simulated ? 'Simulated booking' : '30 minutes, Google Meet') : `${st.times_proposed.length} times on offer`}</p></Card>
    </div>
    {(reviews.length > 0 || draft) && <Card className="mb-6">{draft && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-primary-soft/50 px-4 py-3 last:border-0"><p className="text-sm font-semibold">An email is waiting for your review</p><Button asChild size="sm"><a href={`/review#m${draft.id}`}>Review it</a></Button></div>}<ul className="divide-y divide-border">{reviews.map((r) => <Escalation key={r.id} r={r} here />)}</ul></Card>}

    <Tabs defaultValue={['overview', 'evidence', 'contact', 'conversation', 'history'].includes(tab) ? tab : 'overview'}>
      <TabsList><TabsTrigger value="overview"><FileSearch />Qualification</TabsTrigger><TabsTrigger value="evidence">Evidence <Badge>{ev.length}</Badge></TabsTrigger><TabsTrigger value="contact"><UserRound />Contact</TabsTrigger><TabsTrigger value="conversation"><MessagesSquare />Conversation {msgs.length > 0 && <Badge>{msgs.length}</Badge>}</TabsTrigger><TabsTrigger value="history"><History />History</TabsTrigger></TabsList>

      <TabsContent value="overview" className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card><CardHeader><div><CardTitle>Rubric 2: six signals</CardTitle><CardDescription>{s.qualifyAt}+ qualifies, {s.reviewAt} to {s.qualifyAt - 1} comes to you, under {s.reviewAt} is dropped.</CardDescription></div>{s2 && <span className="text-2xl font-bold tnum">{s2.total}<span className="text-sm font-medium text-muted-foreground"> / 100</span></span>}</CardHeader>
          <CardContent className="grid gap-5">{s2 ? <><p className="text-[13.5px] leading-relaxed">{s2.summary}</p><SignalBars points={s2.points} />
            {[...s2.reasons, ...s2.flags].length > 0 && <ul className="grid gap-1 rounded-md bg-muted/60 p-3 text-[13px]">{[...s2.reasons, ...s2.flags].map((r: string) => <li key={r}>{r}</li>)}</ul>}</> : <p className="text-sm text-muted-foreground">Not scored yet.</p>}</CardContent></Card>
        <div className="grid content-start gap-6">
          <Card><CardHeader><div><CardTitle>Evidence map</CardTitle><CardDescription>Homepage first, then up to {MAX_FETCHES} pages, each only for a fact still missing.</CardDescription></div><Badge>{c.fetches} of {MAX_FETCHES}</Badge></CardHeader>
            <CardContent className="grid gap-3 text-[13px]">
              <Fact q="Already certified?" a={f.certification ? { certified: `Yes, ${f.certification.name ?? 'named certification'}. Stopped here.`, in_progress: `In progress (${f.certification.name ?? 'certification'})`, none: 'No certification on the security page', unknown: 'Unknown, treated as not certified' }[f.certification.value as string] : null} quote={f.certification?.quote} ok={f.certification?.value === 'certified' ? false : !!f.certification} />
              <Fact q="B2B SaaS?" a={f.b2b_saas ? { yes: `Yes, sold to ${f.b2b_saas.buyer ?? 'businesses'}`, no: 'No. Stopped here.', unknown: 'Unknown' }[f.b2b_saas.value as string] : null} quote={f.b2b_saas?.quote} ok={f.b2b_saas?.value === 'yes'} />
              <Fact q="Right stage?" a={[f.stage?.funding_stage, f.stage?.open_roles != null && `${f.stage.open_roles} open roles`, f.stage?.enterprise_tier && 'enterprise tier'].filter(Boolean).join(', ') || null} quote={f.stage?.quote} ok={!!(f.stage?.funding_stage || f.stage?.enterprise_tier || (f.stage?.open_roles ?? 0) >= 5)} />
              <Fact q="Team size" a={f.headcount?.value ? `About ${f.headcount.value} people` : null} quote={f.headcount?.quote} ok={!!f.headcount?.value} />
              {!!f.trail?.length && <ol className="mt-1 grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">{f.trail.map((t: any, i: number) => <li key={i} className="flex gap-2"><span className="tnum">{i + 1}.</span>{t.question} Looked at {t.looked}. {t.found ? 'Answered.' : 'Still unknown.'}</li>)}</ol>}
            </CardContent></Card>
          <Card><CardHeader><div><CardTitle>Rubric 1: funding news</CardTitle><CardDescription>{c.stage ?? 'No funding stage stated'}{c.category ? `, ${c.category}` : ''}. {c.stage1?.reason}</CardDescription></div></CardHeader>
            <ul className="divide-y divide-border text-[13px]">{src.map((x) => <li key={x.id} className="flex justify-between gap-3 px-4 py-2"><Out href={x.url}>{x.title}</Out><span className="shrink-0 text-xs text-muted-foreground">{x.source}</span></li>)}</ul></Card>
          <Card><CardHeader><CardTitle>Sources checked</CardTitle></CardHeader>
            <ul className="divide-y divide-border text-[13px]">{checks.map((k) => <li key={k.source} className="grid gap-0.5 px-4 py-2"><div className="flex items-center justify-between gap-2"><Out href={k.url}>{k.source}</Out><Badge tone={CHECK[k.state][1]}>{CHECK[k.state][0]}</Badge></div><span className="text-xs text-muted-foreground">{k.detail}</span></li>)}</ul></Card>
        </div>
      </TabsContent>

      <TabsContent value="evidence" className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
        <Card>{SIGNALS.map((sg) => { const list = ev.filter((e) => e.signal === sg); return <div key={sg} className="border-b border-border px-4 py-3 last:border-0">
          <div className="flex items-baseline justify-between gap-2"><h3 className="text-[13px] font-semibold">{SIGNAL_NAME[sg]}</h3><span className="text-xs text-muted-foreground tnum">{s2?.points?.[sg] ?? 0} pts</span></div>
          {list.length ? <ul className="mt-2 grid gap-3">{list.map((e) => <li key={e.id} className="text-[13px]"><div className="font-medium">{e.claim}</div><q className="mt-0.5 block text-muted-foreground">{e.quote}</q>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><Basis b={e.basis} /><span>·</span><Out href={e.url}>{e.source}</Out><span>·</span><span>strength {e.strength} of 3</span></div></li>)}</ul>
            : <p className="mt-1 text-xs text-muted-foreground">{SIGNAL_HELP[sg]}. Nothing found.</p>}</div>; })}</Card>
        <Card className="self-start"><CardHeader><div><CardTitle>Add evidence</CardTitle><CardDescription>Something you found yourself. It counts in full and survives re-research.</CardDescription></div></CardHeader>
          <CardContent><form action={addEvidence} className="grid gap-3">{hid}
            <Field label="Signal"><Select name="signal">{SIGNALS.map((sg) => <option key={sg} value={sg}>{SIGNAL_NAME[sg]}</option>)}</Select></Field>
            <Field label="What it shows"><Input name="claim" required maxLength={300} /></Field>
            <Field label="Exact text"><Textarea name="quote" rows={3} /></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Strength"><Select name="strength" defaultValue="2"><option value="1">Slight</option><option value="2">Clear</option><option value="3">Direct</option></Select></Field><Field label="Source"><Input name="source" placeholder="G2" /></Field></div>
            <Field label="Link"><Input name="url" type="url" placeholder="https://" /></Field>
            <div><Submit variant="outline">Add evidence</Submit></div></form></CardContent></Card>
      </TabsContent>

      <TabsContent value="contact" className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
        <div className="grid content-start gap-6">
          <Card><CardHeader><div><CardTitle>Rubric 3: the decision-maker ladder</CardTitle><CardDescription>Highest rung first. Under about 50 people, straight to the CTO or founder. Never below these four. Public sources only.</CardDescription></div></CardHeader>
            <ol className="grid gap-1.5 px-4 pb-1 pt-3">{RUNGS.map((r, i) => { const at = people.filter((p) => p.rank === i + 1); return <li key={r} className="flex items-center gap-3 text-[13px]"><span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${at.some((p) => p.selected) ? 'bg-primary text-white' : at.length ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground'}`}>{i + 1}</span><span className="flex-1">{r}</span><span className="text-xs text-muted-foreground">{at.map((p) => p.name).join(', ') || 'Nobody found'}</span></li>; })}</ol>
            <ul className="mt-3 divide-y divide-border border-t border-border">{people.map((p) => <li key={p.id} className={`grid gap-1 px-4 py-3 ${p.selected ? 'bg-primary-soft/40' : ''}`}>
              <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{p.name}</span>{p.selected && <Badge tone="info">Contact</Badge>}{p.rank && <Badge>Rung {p.rank}</Badge>}<span className="text-[13px] text-muted-foreground">{p.title}</span></div>
              <div className="text-[13px]">{p.email ? <>{p.email} <span className="text-xs text-muted-foreground">· {EMAIL[p.email_status ?? ''] ?? p.email_status}{p.email_score != null && `, score ${p.email_score}`}{p.email_source && `, from ${p.email_source}`}</span></> : <span className="text-muted-foreground">No email {p.selected ? 'found' : 'looked up yet'}</span>}</div>
              <p className="text-xs text-muted-foreground">{p.rank ? p.rationale : 'Not on the ladder.'} Found in <Out href={p.source_url}>{p.source}</Out>.</p>
              {!p.selected && !sent && p.rank && <form action={pickContact} className="mt-1">{hid}<input type="hidden" name="contact" value={p.id} /><Submit size="sm" variant="outline">Use this person instead</Submit></form>}</li>)}</ul></Card>
        </div>
        <div className="grid content-start gap-6">
          <Card><CardHeader><div><CardTitle>About {sel?.name ?? 'the contact'}</CardTitle><CardDescription>Role, priorities and recent updates from public pages. Used to make the first email specific.</CardDescription></div></CardHeader>
            <CardContent>{notes.length ? <ul className="grid gap-3 text-[13px]">{notes.map((n: any, i: number) => <li key={i}><div className="font-medium first-letter:uppercase">{n.text}</div><q className="text-xs text-muted-foreground">{n.quote}</q>{n.url && <div className="text-xs"><Out href={n.url}>Source</Out></div>}</li>)}</ul> : <p className="text-[13px] text-muted-foreground">{sel?.research ? 'Nothing public was found, so the email stays impersonal.' : 'Not researched yet.'}</p>}</CardContent></Card>
          {!sent && <Card><CardHeader><div><CardTitle>Add a person</CardTitle><CardDescription>They become the contact, and a new first email is written.</CardDescription></div></CardHeader>
            <CardContent><form action={addContact} className="grid gap-3">{hid}<Field label="Name"><Input name="name" required /></Field><Field label="Job title"><Input name="title" required /></Field><Field label="Work email"><Input name="email" type="email" required /></Field><div><Submit variant="outline">Use this contact</Submit></div></form></CardContent></Card>}
        </div>
      </TabsContent>

      <TabsContent value="conversation" className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
        <div className="min-w-0">{msgs.length ? <Thread messages={msgs} contact={sel?.name ?? 'Contact'} /> : <Card><CardContent className="py-8 text-center text-[13px] text-muted-foreground">The conversation starts when you approve the first email.</CardContent></Card>}</div>
        <div className="grid content-start gap-6">
          <Card><CardHeader><div><CardTitle className="flex items-center gap-1.5"><Bot className="size-4 text-primary" />Agent state</CardTitle><CardDescription>What the agent carries between replies.</CardDescription></div></CardHeader>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-3 text-[13px]">
              {([['Reply', st.reply_status.replace('_', ' ')], ['Calendar checked', st.calendar_checked ? 'Yes' : 'No'], ['Times on offer', st.times_proposed.length ? st.times_proposed.map((t) => fmtSlot(t).split(' (')[0]).join('; ') : 'None'], ['Times turned down', String(st.times_rejected.length)],
                ['Round', `${st.reply_round} of ${s.maxRounds}`], ['Meeting', st.meeting_status.replace('_', ' ')], ['Logged in CRM', st.crm_logged ? 'Yes' : 'No'], ['Follow-ups sent', `${st.follow_ups} of ${s.followUpDays.length}`], ['Agent emails', `${st.agent_emails} of ${s.maxAgentEmails}`]] as const).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}
            </dl></Card>
          {meeting && <Card><CardHeader><div><CardTitle>Introductory call</CardTitle><CardDescription>{fmtSlot(meeting.start_at)}</CardDescription></div></CardHeader><CardContent className="flex flex-wrap gap-2">{meeting.meet_link && <Button asChild size="sm" variant="outline"><a href={meeting.meet_link} target="_blank" rel="noreferrer">Google Meet</a></Button>}<form action={cancelMeeting}>{hid}<Submit size="sm" variant="destructive" confirm="Mark this call as cancelled?">Mark as cancelled</Submit></form></CardContent></Card>}
          {sent && !c.suppressed && <Card><CardHeader><div><CardTitle>Write a reply yourself</CardTitle><CardDescription>Goes to Review first, so you see the exact text once.</CardDescription></div></CardHeader><CardContent><form action={writeReply} className="grid gap-3">{hid}<Textarea name="text" rows={4} required placeholder="The greeting and signature are added for you." /><div><Submit variant="outline">Add to Review</Submit></div></form></CardContent></Card>}
          {isDemo() && sent && <Card className="border-dashed"><CardHeader><div><CardTitle>Reply as the prospect</CardTitle><CardDescription>Demo only. Watch the agent handle it on its own.</CardDescription></div></CardHeader>
            <CardContent className="grid gap-3"><form action={simulateReply} className="grid gap-2">{hid}<Textarea name="body" rows={2} required /><div><Submit size="sm">Send as prospect</Submit></div></form>
              <div className="flex flex-wrap gap-1.5">{TRY.map((t) => <form action={simulateReply} key={t}>{hid}<input type="hidden" name="body" value={t} /><Submit size="sm" variant="outline" className="h-auto whitespace-normal py-1 text-left font-medium">{t}</Submit></form>)}</div></CardContent></Card>}
        </div>
      </TabsContent>

      <TabsContent value="history"><Card><ol className="divide-y divide-border">{history.map((a) => <li key={a.id} className="flex gap-3 px-4 py-2.5 text-[13px]">
        <span className="mt-1">{a.by === 'person' ? <UserRound className="size-3.5 text-muted-foreground" /> : <Bot className="size-3.5 text-primary" />}</span>
        <div className="min-w-0 flex-1">{a.to_status && <StatusBadge s={a.to_status as Status} />} <span>{a.text}</span><div className="text-xs text-muted-foreground">{a.by === 'person' ? 'You' : a.agent}</div></div><When d={a.at} /></li>)}</ol></Card></TabsContent>
    </Tabs>
  </>;
}

function Fact({ q, a, quote, ok }: { q: string; a: string | null | undefined; quote?: string; ok: boolean }) {
  return <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5">
    <span className="mt-0.5">{a == null ? <CircleDashed className="size-4 text-muted-foreground" /> : ok ? <Check className="size-4 text-success" /> : <X className="size-4 text-destructive" />}</span>
    <div><span className="font-semibold">{q}</span> <span className="text-muted-foreground">{a ?? 'Not found'}</span>{quote && <q className="mt-0.5 block text-xs text-muted-foreground">{quote}</q>}</div>
  </div>;
}
