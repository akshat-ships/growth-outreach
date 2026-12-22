import { Bot, Check, Hand, User } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { Message } from '@/lib/agents/memory';
import { LABEL } from '@/lib/agents/outreach';
import { cn } from '@/lib/utils';
import { When } from './bits';

const INTENT: Record<string, string> = { interested: 'Interested', maybe: 'Hesitant', question: 'Needs more info', not_interested: 'Not interested', unsubscribe: 'Asked to stop', out_of_office: 'Out of office', accepts_time: 'Accepted a time', suggests_time: 'Suggested a time', declines_times: 'None of the times work', unclear: 'Unclear', bounced: 'Bounced' };
const TOOL: Record<string, string> = { check_calendar: 'checked calendar', find_open_times: 'found times', book_meeting: 'booked', send_email: 'sent email', update_crm: 'logged in CRM', close_lead: 'closed lead', escalate: 'handed to you', done: 'done' };

export function Thread({ messages, contact }: { messages: Message[]; contact: string }) {
  return <ol className="grid gap-3">{messages.map((m) => {
    const ours = m.direction === 'out';
    return <li key={m.id} className={cn('rounded-lg border p-4', ours ? 'border-border bg-card' : 'border-primary/15 bg-primary-soft/40')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {ours ? (m.approved_by === 'agent' ? <Bot className="size-4 text-primary" /> : <Hand className="size-4 text-muted-foreground" />) : <User className="size-4 text-muted-foreground" />}
        <span className="text-[13px] font-semibold">{ours ? (m.approved_by === 'agent' ? 'Agent' : 'You') : contact}</span>
        {ours && <Badge>{LABEL[m.kind] ?? m.kind}</Badge>}
        {m.simulated && <Badge tone="outline">Simulated</Badge>}
        {m.sent_to && m.sent_to !== '' && ours && <span className="text-xs text-muted-foreground">to {m.sent_to}</span>}
        <When d={m.at} className="ml-auto" />
      </div>
      <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed">{m.body}</div>
      {ours && !!m.facts?.slots?.length && <p className="mt-3 border-t border-border/70 pt-3 text-xs text-muted-foreground">Sent with each time as a button that opens their booking page.</p>}
      {!ours && (m.analysis ? <div className="mt-3 grid gap-1.5 border-t border-border/70 pt-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-2"><Badge tone={m.analysis.human ? 'danger' : 'info'}>{INTENT[m.analysis.intent] ?? m.analysis.intent}</Badge>
          {m.analysis.confidence != null && <span className="text-xs text-muted-foreground tnum">{Math.round(m.analysis.confidence * 100)}% sure</span>}
          <span className="text-muted-foreground">{m.analysis.summary}</span></div>
        {!!m.analysis.actions?.length && <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><Bot className="size-3.5" />{m.analysis.actions.map((a: string, i: number) => <span key={i} className="inline-flex items-center gap-1">{i > 0 && <span aria-hidden>›</span>}{TOOL[a] ?? a}</span>)}</div>}
        {!m.analysis.action ? <p className="text-xs text-muted-foreground">The agent is working on its answer.</p> : <div className="flex items-center gap-1.5 font-medium">{m.analysis.human ? <Hand className="size-3.5 text-destructive" /> : <Check className="size-3.5 text-success" />}{m.analysis.action}</div>}
      </div> : <p className="mt-2 text-xs text-muted-foreground">The agent is reading this now.</p>)}
    </li>;
  })}</ol>;
}
