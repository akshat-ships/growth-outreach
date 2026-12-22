import { Check, CheckCircle2, ShieldAlert, Sparkles, X } from 'lucide-react';
import { q } from '@/lib/db';
import { LABEL, MAX_CTA, MAX_WORDS, writingRules } from '@/lib/agents/outreach';
import { checkDraft } from '@/lib/rules/email';
import { isDemo } from '@/lib/config';
import { reviewDraft } from '../actions';
import { Submit } from '@/components/app/client';
import { Basis, CompanyLink, Empty, PageHeader } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';

export const metadata = { title: 'Review' };
const EMAIL: Record<string, string> = { valid: 'Verified', accept_all: 'Domain accepts all, not confirmed', unknown: 'Not confirmed', entered: 'Entered by you', invalid: 'Bounced' };

export default async function Review() {
  const rows = await q(`select m.*, c.name, c.stage, p.name pname, p.title ptitle, p.email, p.email_status, p.research from messages m join companies c on c.id=m.company_id join contacts p on p.id=m.contact_id where m.status='draft' order by case m.kind when 'intro' then 1 else 0 end, m.at`);
  const ev = rows.length ? await q(`select * from evidence where company_id = any($1)`, [rows.map((r) => r.company_id)]) : [];
  const ex = rows.length ? await q(`select id, outcome, why, segment from corrections where id = any($1)`, [rows.flatMap((r) => r.facts?.examples ?? [])]) : [];
  const w = await writingRules();
  return <>
    <PageHeader title="Review">Every first email waits here for you, and so does the answer to any reply that isn't a certain yes or no. Approve it as written, edit it, or reject it with a reason. Your edits and reasons are captured and shown to the next similar draft.</PageHeader>
    {!rows.length && <Card><Empty icon={CheckCircle2} title="Nothing to review">First emails appear here as soon as a company is qualified and its contact is found.</Empty></Card>}
    <div className="grid gap-6">{rows.map((m) => {
      const used = ev.filter((e) => m.facts?.evidence?.includes(e.id)), learned = ex.filter((x) => m.facts?.examples?.includes(x.id));
      const checks = m.kind === 'intro' ? checkDraft(m.body, { maxCta: MAX_CTA, maxWords: MAX_WORDS, avoid: w.avoid, anchors: [m.name, m.pname.split(' ')[0], ...ev.filter((e) => e.company_id === m.company_id).map((e) => e.job_title ?? '')] }) : [];
      const notes = [...(m.research?.priorities ?? []), ...(m.research?.updates ?? [])];
      return <Card key={m.id} id={`m${m.id}`} className="grid lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
        <form action={reviewDraft} className="grid content-start gap-4 border-border p-4 lg:border-r">
          <input type="hidden" name="message" value={m.id} />
          <div className="flex flex-wrap items-center gap-2"><CompanyLink id={m.company_id} name={m.name} /><Badge tone={m.kind === 'intro' ? 'info' : 'warning'}>{LABEL[m.kind]}</Badge>{m.facts?.byHand && <Badge>Written by you</Badge>}</div>
          {m.facts?.suggested && <p className="rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-warning">Their reply wasn't a certain yes or no, so the agent drafted this for you to decide. To send call times or close the lead instead, open the company.</p>}
          {m.facts?.blocked && <p className="flex items-start gap-2 rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-warning"><ShieldAlert className="mt-0.5 size-4 shrink-0" />The agent wrote this but it {m.facts.blocked}, so it was held for you.</p>}
          <div className="text-[13px]"><span className="text-muted-foreground">To </span><span className="font-semibold">{m.pname}</span>, {m.ptitle} <span className="text-muted-foreground">· {m.email} · {EMAIL[m.email_status] ?? m.email_status}</span></div>
          <Field label="Subject"><Input name="subject" defaultValue={m.subject} required maxLength={300} /></Field>
          <Field label="Email"><Textarea name="body" defaultValue={m.body} rows={Math.min(22, m.body.split('\n').length + 4)} required /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <Submit name="do" value="approve" variant="success" pendingText="Sending"><Check />{isDemo() ? 'Approve and send (simulated)' : 'Approve and send'}</Submit>
            <Submit name="do" value="save" variant="outline">Save without sending</Submit>
          </div>
          <details className="group rounded-md border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] font-semibold text-destructive"><X className="size-4" />Reject this draft</summary>
            <div className="grid gap-3 border-t border-border p-3">
              <Field label="What's wrong with it?" hint="Your reason is stored with this situation, and the next similar draft sees it. A new draft is written straight away."><Textarea name="reason" rows={2} placeholder="Too generic. Lead with their SOC 2 hiring." /></Field>
              <div><Submit name="do" value="reject" variant="destructive" pendingText="Rejecting">Reject and rewrite</Submit></div>
            </div>
          </details>
        </form>
        <div className="grid content-start gap-5 bg-muted/30 p-4 text-[13px]">
          {checks.length > 0 && <section><h3 className="mb-2 text-xs font-semibold text-muted-foreground">Fixed rules</h3><ul className="grid gap-1">{checks.map((c) => <li key={c.label} className="flex gap-2">{c.ok ? <Check className="size-4 shrink-0 text-success" /> : <X className="size-4 shrink-0 text-destructive" />}<span className={c.ok ? '' : 'text-destructive'}>{c.label}</span></li>)}</ul></section>}
          {learned.length > 0 && <section><h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><Sparkles className="size-3.5 text-primary" />Learned from {learned.length} past {learned.length === 1 ? 'correction' : 'corrections'}</h3><ul className="grid gap-2">{learned.map((x) => <li key={x.id} className="rounded-md border border-border bg-card px-2.5 py-2"><Badge tone={x.outcome === 'rejected' ? 'danger' : 'info'}>{x.outcome}</Badge> <span className="text-muted-foreground">{x.why}</span></li>)}</ul></section>}
          {used.length > 0 && <section><h3 className="mb-2 text-xs font-semibold text-muted-foreground">Based on</h3><ul className="grid gap-2">{used.map((e) => <li key={e.id}><q className="text-foreground">{e.quote}</q><div className="mt-0.5"><Basis b={e.basis} /> · {e.source}</div></li>)}</ul></section>}
          <section><h3 className="mb-2 text-xs font-semibold text-muted-foreground">About {m.pname}</h3>{notes.length ? <ul className="grid gap-2">{notes.map((n: any, i: number) => <li key={i}><span className="block first-letter:uppercase">{n.text}</span><div className="text-xs text-muted-foreground">“{n.quote}”</div></li>)}</ul> : <p className="text-muted-foreground">Nothing public was found, so the draft says nothing personal about them.</p>}</section>
        </div>
      </Card>;
    })}</div>
  </>;
}
