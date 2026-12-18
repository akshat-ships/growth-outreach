/**
 * The scraping job, run by .github/workflows/scrape.yml.
 * Collects companies, reads their sources, then scores them, finds contacts and writes drafts.
 * It never sends email, books calls or touches the CRM: it isn't given those tasks or those keys.
 * Logs on a public repository are public, so this prints counts and never names or addresses.
 */
import { isDemo, keys } from '../lib/config';
import { closeDb, one, q } from '../lib/db';
import { drain, PREPARE, SCRAPE, startRun } from '../lib/orchestrator';
import { istDay } from '../lib/rules/slots';

const BUDGET = 25 * 60_000;

async function main() {
  const missing = [!process.env.DATABASE_URL && 'DATABASE_URL', !keys.anthropic() && !(keys.openai() && keys.openaiModel()) && 'ANTHROPIC_API_KEY (or OPENAI_API_KEY with the OPENAI_MODEL variable)'].filter(Boolean);
  if (missing.length) throw new Error(`Add these under Settings > Secrets and variables > Actions: ${missing.join(', ')}`);
  if (isDemo()) throw new Error('The scraper only runs with APP_MODE=live');
  if (!keys.serper()) console.log('::warning::SERPER_API_KEY is not set, so Dealroom, G2, Indeed and Wellfound are skipped');
  if (!keys.hunter()) console.log('::warning::HUNTER_API_KEY is not set, so contacts are left for the app to find');

  const start = process.env.START;
  if (start === 'schedule' || start === 'manual') {
    const id = await startRun(start, istDay());
    console.log(id ? `Started discovery run ${id}` : "Today's scheduled run already happened");
  }

  const types = [...SCRAPE, ...PREPARE.filter((t) => t !== 'contact.find' || keys.hunter())];
  const began = new Date(), stop = Date.now() + BUDGET;
  let done = 0;
  for (;;) {
    done += await drain(stop - Date.now(), 3, types);
    // Failed steps are retried after a short wait, so stay for those.
    const next = (await one<{ at: Date | null }>(`select min(run_after) at from tasks where status='queued' and type = any($1)`, [types]))?.at;
    if (!next || +new Date(next) + 5000 > stop) break;
    await new Promise((r) => setTimeout(r, Math.max(1000, +new Date(next) - Date.now())));
  }

  for (const r of await q<{ stats: any }>('select stats from runs where created_at >= $1', [new Date(+began - 60_000)]))
    for (const [name, s] of Object.entries((r.stats.sources ?? {}) as Record<string, { count: number; note?: string }>)) console.log(s.note ? `::warning::${name}: ${s.note}` : `${name}: ${s.count} articles`);
  const sum = await q<{ type: string; status: string; n: number }>(`select type, status, count(*)::int n from tasks where finished_at >= $1 and type = any($2) group by 1, 2 order by 1, 2`, [began, types]);
  console.log(`Finished ${done} steps`);
  for (const s of sum) console.log(`  ${s.type}: ${s.n} ${s.status}`);
  const bad = sum.filter((s) => s.status === 'failed' || s.status === 'blocked').reduce((a, s) => a + s.n, 0);
  if (bad) { console.log(`::error::${bad} steps could not finish. The reasons are on the Today page in the app.`); process.exitCode = 1; }
}

main().catch((e) => { console.log(`::error::${String((e as Error).message).replace(/postgres(ql)?:\/\/\S+/g, 'the database')}`); process.exitCode = 1; }).finally(() => closeDb().catch(() => {}));
