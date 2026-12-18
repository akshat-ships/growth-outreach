/** Starts the scraping workflow. The queue in Postgres says what to do, so this only has to wake it. */
import { hasHostedDb, keys, Permanent, scrapesOnGithub } from '../config';
import { api } from './http';

export const WORKFLOW = 'scrape.yml';
const base = () => `https://api.github.com/repos/${keys.ghRepo()}/actions/workflows/${WORKFLOW}`;
const headers = () => ({ authorization: `Bearer ${keys.ghToken()}`, accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10', 'content-type': 'application/json' });

/** Say what is missing before queueing work nobody will pick up. */
export function requireScraper() {
  if (!scrapesOnGithub()) return;
  if (!hasHostedDb()) throw new Permanent('GitHub Actions cannot reach the built-in database. Set DATABASE_URL to a hosted Postgres, or SCRAPE_WITH=app');
  if (!/^[\w.-]+\/[\w.-]+$/.test(keys.ghRepo()) || !keys.ghToken()) throw new Permanent('Set GH_REPO (owner/name) and GH_TOKEN so the app can start the scraper on GitHub');
}
export async function startScraper() {
  await api(`${base()}/dispatches`, { label: 'GitHub', method: 'POST', safe: false, headers: headers(), body: JSON.stringify({ ref: keys.ghRef() }) });
}
export async function scraperState(): Promise<string> {
  const w = await api(base(), { label: 'GitHub', headers: headers() });
  if (w.state !== 'active') throw new Error(`The Scrape workflow is turned off on GitHub (${w.state})`);
  const r = (await api(`${base()}/runs?per_page=1`, { label: 'GitHub', headers: headers() })).workflow_runs?.[0];
  return r ? `Workflow active, last run ${r.conclusion ?? r.status}` : 'Workflow active, not run yet';
}
