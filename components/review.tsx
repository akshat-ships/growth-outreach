import Link from 'next/link';
import { acceptTime, confirmSent, decide, retryTasks } from '@/app/actions';
import { Submit } from './client';

export type ReviewRow = { id: number; company_id: number | null; message_id: number | null; kind: string; title: string; detail: string; payload: any };
/** One thing that needs a person, with the choices that settle it. */
export function Review({ r, here }: { r: ReviewRow; here?: boolean }) {
  const ids = <><input type="hidden" name="company" value={r.company_id ?? ''} /><input type="hidden" name="review" value={r.id} /><input type="hidden" name="message" value={r.message_id ?? ''} /></>;
  const see = r.company_id && !here ? <Link className="btn" href={`/companies/${r.company_id}${['question', 'ambiguous', 'booked_reply'].includes(r.kind) ? '#conversation' : r.kind === 'contact' ? '#contact' : ''}`}>{r.kind === 'contact' ? 'Choose a contact' : 'Open'}</Link> : null;
  const D = ({ v, children, className }: { v: string; children: React.ReactNode; className?: string }) => <Submit name="do" value={v} className={className}>{children}</Submit>;
  let act: React.ReactNode;
  if (r.kind === 'qualification') act = <form action={decide} className="row">{ids}{see}<D v="qualify" className="go">Approve as a fit</D><D v="not_fit">Not a fit</D></form>;
  else if (r.kind === 'meeting_time') act = <div className="row"><form action={acceptTime}>{ids}<Submit className="go">Accept and send invite</Submit></form><form action={decide}>{ids}<D v="other_times">Offer other times</D></form>{see}</div>;
  else if (r.kind === 'ambiguous' || r.kind === 'closed_reply') act = <form action={decide} className="row">{ids}{see}<D v="interested">They're interested</D><D v="declined">They said no</D><D v="dismiss" className="quiet">Dismiss</D></form>;
  else if (r.kind === 'send_unknown') act = <div className="row"><form action={confirmSent}>{ids}<Submit name="went" value="yes">It was sent</Submit></form><form action={confirmSent}>{ids}<Submit name="went" value="no">It was not sent</Submit></form></div>;
  else if (r.kind.startsWith('connect:')) act = <div className="row"><Link className="btn" href="/settings">Open settings</Link><form action={retryTasks}><Submit>Try again</Submit></form></div>;
  else act = <div className="row">{see}{r.kind.startsWith('failed:') && <form action={retryTasks}><input type="hidden" name="task" value={r.payload.taskId} /><Submit>Try again</Submit></form>}<form action={decide}>{ids}<D v="dismiss" className="quiet">Dismiss</D></form></div>;
  return <div className={`item ${['meeting_time', 'qualification'].includes(r.kind) ? 'you' : 'stop'}`}><h3>{r.title}</h3><p>{r.detail}</p>{act}</div>;
}
