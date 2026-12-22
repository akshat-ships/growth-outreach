import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Ban, CalendarPlus, CheckCircle2, MessageSquareReply, Plug, RotateCcw } from 'lucide-react';
import { confirmSent, decide, dismissReview, retryError, retryTasks } from '@/app/actions';
import { Button } from '@/components/ui/button';
import { Submit } from './client';
import { When } from './bits';
import { fmtSlot } from '@/lib/rules/slots';

export type ReviewRow = { id: number; company_id: number | null; message_id: number | null; kind: string; title: string; detail: string; payload: any; created_at: Date };
const KIND: Record<string, string> = {
  qualification: 'Qualification', contact: 'Contact', question: 'Needs more info', maybe: 'Hesitant', ambiguous: 'Unclear reply', stalled: 'Stalled', guardrail: 'Guardrail',
  no_response: 'No response', send_unknown: 'Delivery', alt_contact: 'Other contact', closed_reply: 'Closed lead', failed: 'Failed step',
};

/** One thing the agents handed to a person, with the choices that settle it. */
export function Escalation({ r, here }: { r: ReviewRow; here?: boolean }) {
  const ids = <><input type="hidden" name="company" value={r.company_id ?? ''} /><input type="hidden" name="review" value={r.id} /><input type="hidden" name="message" value={r.message_id ?? ''} /></>;
  const open = (label: string, hash = '') => !here && r.company_id ? <Button asChild variant="outline" size="sm"><Link href={`/companies/${r.company_id}${hash}`}>{label}<ArrowUpRight /></Link></Button> : null;
  const D = ({ v, children, variant = 'outline' as const }: { v: string; children: React.ReactNode; variant?: 'outline' | 'default' | 'destructive' | 'success' }) => <Submit name="do" value={v} size="sm" variant={variant}>{children}</Submit>;
  const dismiss = <form action={dismissReview}><input type="hidden" name="review" value={r.id} /><Submit size="sm" variant="ghost">Dismiss</Submit></form>;
  let act: React.ReactNode;
  const k = r.kind.startsWith('failed') ? 'failed' : r.kind;
  if (k === 'qualification') act = <form action={decide} className="flex flex-wrap gap-2">{ids}<D v="qualify" variant="default"><CheckCircle2 />Approve as a fit</D><D v="not_fit">Not a fit</D>{open('See the evidence')}</form>;
  else if (['question', 'maybe', 'ambiguous', 'stalled', 'guardrail', 'closed_reply'].includes(k)) act = <div className="flex flex-wrap gap-2">{r.payload?.suggested && <Button asChild size="sm"><Link href="/review"><MessageSquareReply />See the drafted reply</Link></Button>}<form action={decide} className="contents">{ids}{r.payload?.time && <><input type="hidden" name="time" value={r.payload.time} /><D v="book" variant="success"><CalendarPlus />Book {fmtSlot(r.payload.time).split(' (')[0]}</D></>}<D v="interested" variant={r.payload?.time || r.payload?.suggested ? 'outline' : 'success'}><CalendarPlus />Send times</D><D v="declined"><Ban />Not interested, close</D></form>{open('Write a reply', '?tab=conversation')}{dismiss}</div>;
  else if (k === 'no_response') act = <div className="flex flex-wrap gap-2"><form action={decide} className="contents">{ids}<D v="close">Close it</D></form>{open('Choose another contact', '?tab=contact')}{dismiss}</div>;
  else if (k === 'contact') act = <div className="flex flex-wrap gap-2">{open('Choose a contact', '?tab=contact')}{dismiss}</div>;
  else if (k === 'send_unknown') act = <div className="flex flex-wrap gap-2"><form action={confirmSent}>{ids}<Submit name="went" value="yes" size="sm" variant="outline">It was sent</Submit></form><form action={confirmSent}>{ids}<Submit name="went" value="no" size="sm" variant="outline">It was not sent</Submit></form></div>;
  else if (r.payload?.incidentId) act = <div className="flex flex-wrap gap-2"><form action={retryError}><input type="hidden" name="incident" value={r.payload.incidentId} /><Submit size="sm" variant="outline"><RotateCcw />Try now</Submit></form>
    {k.startsWith('connect:') ? <Button asChild size="sm" variant="outline"><Link href="/settings"><Plug />Open settings</Link></Button> : r.payload.companyId && !here && <Button asChild size="sm" variant="outline"><Link href={`/companies/${r.payload.companyId}`}>Open company<ArrowUpRight /></Link></Button>}
    <Button asChild size="sm" variant="ghost"><Link href={`/mistakes#e${r.payload.incidentId}`}>Details</Link></Button>{dismiss}</div>;
  else if (k.startsWith('connect:')) act = <div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="outline"><Link href="/settings"><Plug />Open settings</Link></Button><form action={retryTasks}><Submit size="sm" variant="outline"><RotateCcw />Try again</Submit></form>{dismiss}</div>;
  else if (k === 'failed' && r.payload?.time) act = <div className="flex flex-wrap gap-2"><form action={decide} className="contents">{ids}<input type="hidden" name="time" value={r.payload.time} /><D v="book" variant="success"><CalendarPlus />Try booking {fmtSlot(r.payload.time).split(' (')[0]} again</D><D v="interested">Offer new times</D></form>{dismiss}</div>;
  else act = <div className="flex flex-wrap gap-2">{open('Open')}{r.payload?.taskId && <form action={retryTasks}><input type="hidden" name="task" value={r.payload.taskId} /><input type="hidden" name="review" value={r.id} /><Submit size="sm" variant="outline"><RotateCcw />Try again</Submit></form>}{dismiss}</div>;
  return <li className="grid gap-2 px-4 py-3.5">
    <div className="flex items-start gap-2.5">
      {k === 'qualification' ? <MessageSquareReply className="mt-0.5 size-4 shrink-0 text-primary" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="text-sm font-semibold">{r.title}</h3><When d={r.created_at} /></div>
        <p className="mt-0.5 text-[13px] text-muted-foreground"><span className="font-medium text-foreground/80">{KIND[k] ?? (k.startsWith('connect:') ? 'Service problem' : k.startsWith('error:') ? 'Error' : 'Needs you')}.</span> {r.detail}</p></div>
    </div>
    <div className="pl-6.5">{act}</div>
  </li>;
}
