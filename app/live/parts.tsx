'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, Pencil } from 'lucide-react';
import { reviewDraft } from '../actions';
import { Submit } from '@/components/app/client';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/form';

/** The draft as text until Edit is pressed. What is on screen is exactly what is sent. */
export function Draft({ id, subject: s0, body: b0, demo }: { id: number; subject: string; body: string; demo: boolean }) {
  const [edit, setEdit] = useState(false), [subject, setSubject] = useState(s0), [body, setBody] = useState(b0);
  return <form action={reviewDraft} className="grid gap-3">
    <input type="hidden" name="message" value={id} />
    <div className="text-[13px]"><span className="block text-xs text-muted-foreground">Subject</span>
      {edit ? <Input name="subject" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={300} className="mt-1" /> : <><input type="hidden" name="subject" value={subject} /><b>{subject}</b></>}</div>
    {edit ? <Textarea name="body" aria-label="Email" rows={11} value={body} onChange={(e) => setBody(e.target.value)} required />
      : <><input type="hidden" name="body" value={body} /><div tabIndex={0} aria-label="Email text" className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 px-3 py-2 text-[13px] leading-relaxed">{body}</div></>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={() => setEdit(!edit)}><Pencil />{edit ? 'Done editing' : 'Edit'}</Button>
      <Submit name="do" value="approve" variant="success" pendingText="Sending"><Check />{demo ? 'Approve and send (simulated)' : 'Approve and send'}</Submit>
    </div>
  </form>;
}

/** Keeps the newest email in view when one arrives, without moving the page. */
export function Latest({ mark, children }: { mark: string; children: React.ReactNode }) {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => { if (r.current) r.current.scrollTop = r.current.scrollHeight; }, [mark]);
  return <div ref={r} tabIndex={0} aria-label="Emails, oldest first" className="grid max-h-[340px] content-start gap-2 overflow-y-auto p-3">{children}</div>;
}
