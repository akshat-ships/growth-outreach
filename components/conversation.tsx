import Link from 'next/link';
import type { Message } from '@/lib/agents/memory';
import { isDemo } from '@/lib/config';
import { simulateReply, writeReply } from '@/app/actions';
import { Submit } from './client';
import { When } from './ui';

const INTENT: Record<string, string> = { interested: 'Interested', not_interested: 'Declined', unsubscribe: 'Asked to stop', out_of_office: 'Out of office', product_question: 'Product question', accepts_time: 'Accepted a time', suggests_time: 'Suggested a time', unclear: 'Unclear', bounced: 'Bounced' };
export function Thread({ messages, contact }: { messages: Message[]; contact: string }) {
  return <>{messages.map((m) => <article key={m.id} className={`msg ${m.direction}`}><div className="row" style={{ justifyContent: 'space-between' }}><h3>{m.direction === 'out' ? `You to ${contact}` : contact}{m.simulated && <span className="soft small" style={{ fontWeight: 400 }}> (simulated)</span>}</h3><When d={m.at} /></div>
    <div className="small soft" style={{ marginBottom: 8 }}>{m.subject}</div><div className="mail">{m.body}</div>
    {m.direction === 'in' && (m.analysis ? <div className="read"><p><strong>{INTENT[m.analysis.intent] ?? m.analysis.intent}</strong>{m.analysis.confidence != null && <span className="soft"> ({Math.round(m.analysis.confidence * 100)}% sure)</span>}. {m.analysis.summary}</p><p>{m.analysis.action}</p></div> : <p className="soft small">Being read now.</p>)}</article>)}</>;
}
const TRY = ['Sounds interesting, tell me more.', 'Not interested, thanks.', 'Yes', 'I am out of office until 4 January. For anything urgent write to ops@team.example.', 'Does Sprinto support FedRAMP?', 'Could we do Thursday at 4 pm?', 'The second option works for me.'];
export function ReplyTools({ companyId, sent, stopped }: { companyId: number; sent: boolean; stopped: boolean }) {
  return <div style={{ display: 'grid', gap: 20, marginTop: 20 }}>
    {!stopped && sent && <details><summary>Write a reply yourself</summary><form action={writeReply}><input type="hidden" name="company" value={companyId} /><label>Your reply<small>The greeting and signature are added for you</small><textarea name="text" rows={4} required /></label><Submit>Add to drafts</Submit></form></details>}
    {isDemo() && sent && <div className="empty"><h3>Try a reply</h3><p className="small soft">Demo mode only. Send something as the prospect and watch how the agents handle it.</p>
      <form action={simulateReply}><input type="hidden" name="company" value={companyId} /><label><span className="small">Reply as the prospect</span><textarea name="body" rows={2} required /></label><Submit>Send as prospect</Submit></form>
      <div className="row" style={{ marginTop: 12 }}>{TRY.map((t) => <form action={simulateReply} key={t}><input type="hidden" name="company" value={companyId} /><input type="hidden" name="body" value={t} /><Submit className="quiet">{t}</Submit></form>)}</div></div>}
    {!sent && <p className="soft">The conversation starts once the <Link href="/drafts">intro email</Link> is approved and sent.</p>}
  </div>;
}
