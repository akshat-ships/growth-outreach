'use client';
import './globals.css';
/** Shown when nothing can load, which nearly always means the database can't be reached. */
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return <html lang="en"><body><main className="grid min-h-screen place-items-center p-6 text-center"><div className="max-w-md">
    <h1 className="text-lg font-bold">Growth Engine can't load right now</h1>
    <p className="mt-2 text-sm text-muted-foreground">The database probably isn't answering. Nothing is lost: waiting work carries on when it's back. If this lasts, check that the Supabase project isn't paused.</p>
    <button onClick={reset} className="mt-5 h-9 cursor-pointer rounded-md bg-primary px-4 text-sm font-semibold text-white">Try again</button>
  </div></main></body></html>;
}
