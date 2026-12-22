/** On your own computer there is no hosted cron, so the server keeps time itself. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL || process.env.NEXT_PHASE === 'phase-production-build') return;
  const g = globalThis as { __gopsTimer?: NodeJS.Timeout };
  if (g.__gopsTimer) return;
  const { localSchedule, drain } = await import('./lib/orchestrator');
  const { needsSetup } = await import('./lib/auth');
  g.__gopsTimer = setInterval(async () => {
    if (needsSetup()) return;
    try { await localSchedule(); await drain(); } catch (e) { console.error('Scheduler:', (e as Error).message); }
  }, 60_000);
}

/** A page or route that crashed. Kept with the other errors, so nothing fails without a trace. */
export async function onRequestError(e: unknown, req: { path: string }) {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const digest = String((e as { digest?: string })?.digest ?? '');
  if (digest.startsWith('NEXT_') || /failed to find server action/i.test(String((e as Error)?.message))) return; // redirects, and pages left open across a deploy
  const { recordError } = await import('./lib/errors');
  await recordError(e, { step: `app.page ${req.path.split('?')[0].replace(/\/book\/[^/]+/, '/book').replace(/\d+/g, '#')}`, doing: 'A page', outcome: 'gave_up' });
}
