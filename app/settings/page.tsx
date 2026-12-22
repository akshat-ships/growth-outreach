import { Check, Minus, Pause, Play, X } from 'lucide-react';
import { getMeta } from '@/lib/db';
import { hasHostedDb, isDemo, keys, scrapesOnGithub, usesEmbeddings } from '@/lib/config';
import { settings } from '@/lib/settings';
import { RETRY } from '@/lib/agents/agent';
import { googleAccount } from '@/lib/connectors/google';
import type { Result } from '@/lib/doctor';
import { checkAccounts, googleOff, saveSettingsAction, toggleAgent } from '../actions';
import { Submit } from '@/components/app/client';
import { PageHeader, When } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Settings' };
const TOOL = (t: string) => t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export default async function Settings() {
  const [s, g, doc] = await Promise.all([settings(), googleAccount(), getMeta<{ at: string; results: Result[] }>('doctor')]);
  const acc: [string, boolean, string][] = [
    ['Database', hasHostedDb(), hasHostedDb() ? 'Supabase (DATABASE_URL)' : 'Local database on this machine'],
    ['AI model', !!keys.aiKey(), keys.aiKey() ? `${keys.aiModel()} at ${keys.aiBase().replace(/^https?:\/\//, '')}` : 'Add AI_API_KEY. Demo mode uses built-in rules.'],
    ['Meaning search', usesEmbeddings(), keys.openai() ? `OpenAI ${keys.embedModel()}` : 'Optional. Without OPENAI_API_KEY, corrections are matched by wording.'],
    ['Web search', !!keys.serper(), keys.serper() ? 'Serper' : 'Add SERPER_API_KEY for G2, job posts and contact research'],
    ['Hunter', !!keys.hunter(), keys.hunter() ? 'Finds and verifies work emails' : 'Add HUNTER_API_KEY'],
    ['Google', !!g, g ? `Gmail and Calendar as ${g}` : keys.googleId() ? 'Ready to connect' : 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET'],
    ['HubSpot', !!keys.hubspot(), keys.hubspot() ? 'Private app token' : 'Add HUBSPOT_TOKEN'],
    ['GitHub Actions', scrapesOnGithub() && !!keys.ghToken(), scrapesOnGithub() ? (keys.ghRepo() || 'Add GH_REPO and GH_TOKEN') : 'Scraping runs inside the app'],
    ['Agent wake-up', !!keys.cron(), keys.cron() ? 'Every 15 minutes from GitHub Actions' : 'Add CRON_SECRET'],
  ];
  return <>
    <PageHeader title="Settings" actions={<form action={checkAccounts}><Submit variant="outline" pendingText="Checking">Test accounts</Submit></form>}>Keys live in your environment and GitHub secrets, never here. {isDemo() ? 'Demo mode: nothing is really sent.' : 'Live mode.'}</PageHeader>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="grid content-start gap-6">
        <Card><CardHeader><div><CardTitle>The agent</CardTitle><CardDescription>{s.autonomous ? 'Replies, follows up, offers times and books calls on its own. Only escalations come to you.' : 'Paused. Every reply and follow-up comes to you instead.'}</CardDescription></div>
          <form action={toggleAgent}><Submit size="sm" variant={s.autonomous ? 'outline' : 'success'}>{s.autonomous ? <><Pause />Pause</> : <><Play />Resume</>}</Submit></form></CardHeader>
          <CardContent className="text-[13px] text-muted-foreground">You always approve the first email to each person. After that the agent writes, and every email it writes passes the guardrails: approved product facts only, no links, prices, discounts, percentages or guarantees, under 180 words.</CardContent></Card>
        <Card><CardHeader><div><CardTitle>Accounts</CardTitle><CardDescription>{doc ? <>Last tested <When d={doc.at} /></> : 'Not tested yet'}</CardDescription></div></CardHeader>
          <ul className="divide-y divide-border">{acc.map(([n, ok, note]) => { const t = doc?.results.find((r) => n.startsWith(r.name) || r.name.startsWith(n)); return <li key={n} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
            <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${ok ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'}`}>{ok ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}</span>
            <div className="min-w-0 flex-1"><div className="font-semibold">{n}</div><div className="break-words text-xs text-muted-foreground">{note}</div>{t && !t.ok && ok && <div className="mt-0.5 flex gap-1 text-xs text-destructive"><X className="size-3.5 shrink-0" />{t.note}</div>}</div>
            {n === 'Google' && keys.googleId() && (g ? <form action={googleOff}><Submit size="sm" variant="ghost" confirm="Disconnect Google? Emails and bookings stop until you reconnect.">Disconnect</Submit></form> : <Button asChild size="sm" variant="outline"><a href="/api/google/start">Connect</a></Button>)}</li>; })}</ul></Card>
        <Card><CardHeader><div><CardTitle>When a step fails</CardTitle><CardDescription>What the agent does for each tool, decided in advance.</CardDescription></div></CardHeader>
          <Table><TableHeader><TableRow><TableHead>Tool</TableHead><TableHead>Brief outage</TableHead><TableHead>Lasting failure</TableHead></TableRow></TableHeader>
            <TableBody>{Object.entries(RETRY).map(([k, v]) => <TableRow key={k}><TableCell className="font-medium">{TOOL(k)}</TableCell><TableCell className="text-[13px] text-muted-foreground">{v.transient}</TableCell><TableCell className="text-[13px] text-muted-foreground">{v.permanent}</TableCell></TableRow>)}</TableBody></Table></Card>
      </div>
      <Card className="self-start"><CardHeader><div><CardTitle>How the engine behaves</CardTitle><CardDescription>Changes apply from the next step.</CardDescription></div></CardHeader>
        <CardContent><form action={saveSettingsAction} className="grid gap-6">
          <fieldset className="grid gap-3"><legend className="mb-1 text-[13px] font-semibold">Safety</legend>
            <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5"><span><span className="block text-[13px] font-medium">Agent acts on its own</span><span className="block text-xs text-muted-foreground">Off: every reply comes to you.</span></span><Switch name="autonomous" defaultChecked={s.autonomous} /></label>
            <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5"><span><span className="block text-[13px] font-medium">Answer product questions without you</span><span className="block text-xs text-muted-foreground">Uses only the approved facts. Off: an answer is drafted for you to approve.</span></span><Switch name="answerQuestions" defaultChecked={s.answerQuestions} /></label>
            <Field label="Test inbox" hint="While set, every email goes here instead of to prospects. Leave empty to email real people."><Input name="testInbox" type="email" defaultValue={s.testInbox} placeholder="you@yourcompany.com" /></Field>
          </fieldset>
          <fieldset className="grid gap-3"><legend className="mb-1 text-[13px] font-semibold">Sender</legend>
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Name"><Input name="senderName" defaultValue={s.senderName} required /></Field><Field label="Title"><Input name="senderTitle" defaultValue={s.senderTitle} /></Field></div>
            <Field label="Opt-out line" hint="Ends every first email."><Input name="optOut" defaultValue={s.optOut} /></Field>
            <Field label="Approved product facts" hint="One per line. The only claims the agent may make about Sprinto. A question these don't answer goes to you."><Textarea name="productFacts" rows={4} defaultValue={s.productFacts.join('\n')} required /></Field>
          </fieldset>
          <fieldset className="grid gap-3"><legend className="mb-1 text-[13px] font-semibold">Qualification</legend>
            <div className="grid gap-3 sm:grid-cols-3"><Field label="Qualify at"><Input name="qualifyAt" type="number" min={1} max={100} defaultValue={s.qualifyAt} /></Field><Field label="Review from"><Input name="reviewAt" type="number" min={0} max={99} defaultValue={s.reviewAt} /></Field><Field label="Shortlist per run"><Input name="shortlistSize" type="number" min={1} max={50} defaultValue={s.shortlistSize} /></Field></div>
          </fieldset>
          <fieldset className="grid gap-3"><legend className="mb-1 text-[13px] font-semibold">Follow-ups and scheduling</legend>
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Follow-up waits" hint="Working days, comma separated"><Input name="followUpDays" defaultValue={s.followUpDays.join(', ')} /></Field><Field label="Out-of-office pause" hint="Days, when no return date is given"><Input name="oooDefaultDays" type="number" min={1} max={30} defaultValue={s.oooDefaultDays} /></Field>
              <Field label="Gap between calls" hint="Minutes"><Input name="gapMinutes" type="number" min={15} max={240} defaultValue={s.gapMinutes} /></Field><Field label="Earliest call" hint="Hours from now"><Input name="leadHours" type="number" min={1} max={168} defaultValue={s.leadHours} /></Field>
              <Field label="Certainty to act alone, %" hint="A yes or no below this comes to you"><Input name="sureAt" type="number" min={75} max={99} defaultValue={s.sureAt} /></Field><Field label="Scheduling rounds" hint="Before you take over"><Input name="maxRounds" type="number" min={1} max={20} defaultValue={s.maxRounds} /></Field><Field label="Agent emails per person" hint="After their first reply"><Input name="maxAgentEmails" type="number" min={1} max={30} defaultValue={s.maxAgentEmails} /></Field></div>
          </fieldset>
          <fieldset className="grid gap-3"><legend className="mb-1 text-[13px] font-semibold">Disagreement score</legend>
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Show after" hint="Drafts in a group"><Input name="minDrafts" type="number" min={1} max={100} defaultValue={s.minDrafts} /></Field><Field label="Flag above"><Input name="flagAbove" type="number" min={1} max={100} defaultValue={s.flagAbove} /></Field></div>
          </fieldset>
          <div><Submit>Save settings</Submit></div>
        </form></CardContent></Card>
    </div>
    <p className="mt-6 text-xs text-muted-foreground">Status: <Badge tone={isDemo() ? 'warning' : 'success'}>{isDemo() ? 'Demo' : 'Live'}</Badge></p>
  </>;
}
