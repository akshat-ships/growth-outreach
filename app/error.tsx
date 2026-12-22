'use client';
import { Button } from '@/components/ui/button';
/** Shown inside the app when one page fails. The rest of the app keeps working. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const old = /server action/i.test(error.message);
  return <div className="mx-auto max-w-md py-20 text-center">
    <h1 className="text-lg font-bold">{old ? 'The app was updated' : "This page couldn't load"}</h1>
    <p className="mt-2 text-sm text-muted-foreground">{old ? 'This tab was open from before. Reload it and try again.' : 'It has been logged under Errors. The agent keeps working in the background.'}{error.digest && !old ? ` Reference ${error.digest}.` : ''}</p>
    <div className="mt-5 flex justify-center gap-2"><Button onClick={() => (old ? location.reload() : reset())}>{old ? 'Reload' : 'Try again'}</Button></div>
  </div>;
}
