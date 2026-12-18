'use client';
export default function Err({ error, reset }: { error: Error; reset: () => void }) {
  return <div className="empty"><h2>This page could not load</h2><p>{error.message || 'Check the terminal for details.'}</p><button onClick={reset}>Try again</button></div>;
}
