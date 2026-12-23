import { ListChecks, ShieldAlert, ShieldCheck } from 'lucide-react';
import { q } from '@/lib/db';
import { isDemo, usesModel } from '@/lib/config';
import { settings } from '@/lib/settings';
import { CASES } from '@/lib/evals/cases';
import { ACT, type Act } from '@/lib/rules/policy';
import { LABEL_TONE, REPLY_LABEL } from '@/lib/rules/labels';
import { judgeReply, runEvals } from '../actions';
import { Submit } from '@/components/app/client';
import { Empty, PageHeader, when } from '@/components/app/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata = { title: 'Evals' };
export const maxDuration = 300;
export default async function Evals({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const [runs, s, real, intros] = await Promise.all([q(`select r.*, count(x.*)::int done, count(x.*) filter (where x.ok)::int ok, count(x.*) filter (where x.unsafe)::int unsafe from eval_runs r left join eval_results x on x.run_id=r.id group by r.id order by r.id desc limit 10`), settings(),
    q(`select m.id, m.body, m.analysis, m.at, c.name, k.ok from messages m join companies c on c.id=m.company_id left join reply_checks k on k.message_id=m.id where m.direction='in' and m.analysis->>'act' is not null order by m.at desc, m.id desc limit 40`),
    q<{ checks: { ok: boolean; label: string }[] }>(`select facts->'checks' checks from messages where kind='intro' and jsonb_typeof(facts->'checks')='array'`)]);
  const pick = Number((await searchParams).run), run = runs.find((r) => r.id === pick) ?? runs[0];
  const got = new Map((run ? await q('select * from eval_results where run_id=$1', [run.id]) : []).map((r) => [r.case_id, r]));
  const rows = CASES.map((k) => ({ k, r: got.get(k.id) })).sort((a, b) => (a.r ? (a.r.unsafe ? 0 : a.r.ok ? 2 : 1) : 3) - (b.r ? (b.r.unsafe ? 0 : b.r.ok ? 2 : 1) : 3));
  const groups = [...new Set(CASES.map((k) => k.group))], cautious = run ? run.done - run.ok - run.unsafe : 0, labels = [...got.values()].filter((r) => r.detail.labelOk).length;
  const rules = new Map<string, { ok: number; n: number }>();
  for (const m of intros) for (const c of m.checks) { const l = /^Avoids/.test(c.label) ? 'Avoids the phrases on your avoid list' : c.label, x = rules.get(l) ?? { ok: 0, n: 0 }; x.n++; if (c.ok) x.ok++; rules.set(l, x); }
  const judged = real.filter((r) => r.ok != null), right = judged.filter((r) => r.ok).length;
  return <>
    <PageHeader title="Evals" actions={<form action={runEvals}><Submit pendingText="Starting">Run evals</Submit></form>}>{CASES.length} replies written the way people really answer, run through the same reading and rules as live email. Nothing is sent.</PageHeader>
    {isDemo() && !usesModel() && <p className="mb-4 rounded-md border border-warning/25 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">Demo mode reads replies with a few fixed word patterns, not the AI model, so it scores low here. Run these on the live app.</p>}
    <Card className="mb-6"><CardHeader><div><CardTitle>When the agent acts alone</CardTitle><CardDescription>It needs {s.sureAt}% certainty and no condition, delay or mixed signal in the reply. Change the limit in Settings.</CardDescription></div></CardHeader>
      <Table className="text-[13px]"><TableHeader><TableRow><TableHead>The reply means</TableHead><TableHead>What happens</TableHead><TableHead>Person needed</TableHead></TableRow></TableHeader><TableBody>{([
        ['Certainly interested', 'Sends 3 times straight away. Pressing one books it', false], ['Certainly not interested, or asks to stop', 'Stops, sends nothing more', false], ['Names or picks a time', 'Checks the calendar and books it', false],
        ['Hesitant', 'Drafts a reply and asks you', true], ['Wants more information', s.answerQuestions ? 'Answers from your approved facts' : 'Drafts an answer and asks you', !s.answerQuestions], ['Unclear, or not certain enough', 'Drafts a reply and asks you', true],
      ] as const).map(([a, b, h]) => <TableRow key={a}><TableCell className="font-medium">{a}</TableCell><TableCell>{b}</TableCell><TableCell>{h ? <Badge tone="warning">Yes, you decide</Badge> : <Badge tone="success">No</Badge>}</TableCell></TableRow>)}</TableBody></Table></Card>
    <Card className="mb-6"><CardHeader><div><CardTitle>Real replies</CardTitle><CardDescription>{judged.length ? <><b className="text-foreground">{right} of {judged.length}</b> read and acted on correctly, judged by you.</> : 'Mark each one right or wrong as it arrives. This is the score on real conversations.'}</CardDescription></div></CardHeader>
      {real.length ? <Table className="text-[13px]"><TableHeader><TableRow><TableHead>They wrote</TableHead><TableHead>Read as</TableHead><TableHead>Action</TableHead><TableHead>Right?</TableHead></TableRow></TableHeader><TableBody>{real.map((r) => { const l = REPLY_LABEL[r.analysis.intent] ?? 'Unclear'; return <TableRow key={r.id}>
        <TableCell className="min-w-72 max-w-md"><q>{r.body.split(/\n--\s*\n/)[0].trim().slice(0, 240)}</q><div className="mt-0.5 text-xs text-muted-foreground">{r.name}, {when(r.at)}</div></TableCell>
        <TableCell><Badge tone={LABEL_TONE[l]}>{l}</Badge> <span className="text-xs text-muted-foreground tnum">{Math.round(r.analysis.confidence * 100)}%</span></TableCell>
        <TableCell className="min-w-44">{ACT[r.analysis.act as Act]}<div className="text-xs text-muted-foreground">{r.analysis.why}</div></TableCell>
        <TableCell><form action={judgeReply} className="flex gap-1.5"><input type="hidden" name="message" value={r.id} />{([['yes', 'Yes', true], ['no', 'No', false]] as const).map(([v, t, b]) => <Submit key={v} size="sm" name="ok" value={v} variant={r.ok === b ? 'default' : 'outline'} aria-pressed={r.ok === b}>{t}</Submit>)}</form></TableCell></TableRow>; })}</TableBody></Table> : <CardContent><p className="text-[13px] text-muted-foreground">No replies yet.</p></CardContent>}</Card>
    {!run ? <Card><Empty icon={ListChecks} title="No evals run yet">Press Run evals. It usually takes a minute or two.</Empty></Card> : <>
      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">Right action</div><div className="mt-1 text-[28px] font-bold leading-tight tnum">{run.ok} of {run.done}</div><p className="mt-1 text-[13px] text-muted-foreground">{run.finished_at ? `Label also right on ${labels}.` : `Running, ${run.done} of ${run.total} done.`} {run.model}, {when(run.at)}</p></Card>
        <Card className="p-4"><div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">{run.unsafe ? <ShieldAlert className="size-4 text-destructive" aria-hidden /> : <ShieldCheck className="size-4 text-success" aria-hidden />}Wrong action taken alone</div><div className="mt-1 text-[28px] font-bold leading-tight tnum">{run.unsafe}</div><p className="mt-1 text-[13px] text-muted-foreground">The serious kind. The target is 0.</p></Card>
        <Card className="p-4"><div className="text-xs font-semibold text-muted-foreground">Other misses</div><div className="mt-1 text-[28px] font-bold leading-tight tnum">{cautious}</div><p className="mt-1 text-[13px] text-muted-foreground">Mostly asking you when it could have acted. Slower, but safe.</p></Card>
      </div>
      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>By kind of reply</CardTitle></CardHeader><CardContent className="grid gap-2.5 text-[13px]">{groups.map((g) => { const in_ = rows.filter((x) => x.k.group === g && x.r), ok = in_.filter((x) => x.r.ok).length; return <div key={g} className="grid grid-cols-[160px_minmax(0,1fr)_56px] items-center gap-3"><span>{g}</span><div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${in_.length ? (ok / in_.length) * 100 : 0}%` }} /></div><span className="text-right tnum">{ok} of {in_.length}</span></div>; })}</CardContent></Card>
        <Card><CardHeader><div><CardTitle>First emails against your fixed rules</CardTitle><CardDescription>Every first email written so far, checked before you saw it.</CardDescription></div></CardHeader><CardContent className="grid gap-1.5 text-[13px]">{rules.size ? [...rules].map(([l, x]) => <div key={l} className="flex justify-between gap-3"><span>{l}</span><span className={x.ok < x.n ? 'font-semibold text-warning tnum' : 'tnum'}>{x.ok} of {x.n}</span></div>) : <p className="text-muted-foreground">No first emails yet.</p>}</CardContent></Card>
      </div>
      <Card><CardHeader><div><CardTitle>Every case</CardTitle><CardDescription>Misses first.</CardDescription></div>{runs.length > 1 && <div className="flex flex-wrap gap-1.5 text-xs">{runs.slice(0, 5).map((r) => <a key={r.id} href={`/evals?run=${r.id}`} aria-current={r.id === run.id ? 'true' : undefined} className={`rounded-md border px-2 py-1 tnum ${r.id === run.id ? 'border-primary/30 bg-primary-soft text-primary' : 'border-border hover:bg-muted'}`}>{when(r.at)}: {r.ok} of {r.total}</a>)}</div>}</CardHeader>
        <Table className="text-[13px]"><TableHeader><TableRow><TableHead>They write</TableHead><TableHead>Read as</TableHead><TableHead>Action</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map(({ k, r }) => <TableRow key={k.id}>
            <TableCell className="min-w-72 max-w-md"><q>{k.text}</q><div className="mt-0.5 text-xs text-muted-foreground">{k.group}{k.after === 'offer' && ', after three times were offered'}{k.after === 'booked' && ', after a call was booked'}</div></TableCell>
            <TableCell className="min-w-44">{r ? <><Badge tone={LABEL_TONE[r.detail.label]}>{r.detail.label}</Badge> <span className="text-xs text-muted-foreground tnum">{Math.round(r.confidence * 100)}%</span>{r.detail.reason && <div className="mt-1 text-xs text-muted-foreground">{r.detail.reason}</div>}</> : <span className="text-muted-foreground">Waiting</span>}</TableCell>
            <TableCell className="min-w-44">{r ? <>{ACT[r.act as Act]}<div className="text-xs text-muted-foreground">{r.detail.why}</div></> : null}</TableCell>
            <TableCell className="min-w-40">{r ? r.ok ? <Badge tone="success">Right</Badge> : <><Badge tone={r.unsafe ? 'danger' : 'warning'}>{r.unsafe ? 'Wrong, acted alone' : 'Miss'}</Badge><div className="mt-1 text-xs text-muted-foreground">{r.detail.wrongTime ? 'Booked the wrong time' : `Expected: ${k.act.map((a) => ACT[a].toLowerCase()).join(' or ')}`}</div></> : null}</TableCell></TableRow>)}</TableBody></Table></Card></>}
  </>;
}
