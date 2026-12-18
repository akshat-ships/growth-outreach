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
