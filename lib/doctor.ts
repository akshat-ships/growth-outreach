/** Makes one small, harmless call to each service so a bad key shows up here and not halfway through a run. */
import { z } from 'zod';
import { keys, scrapesOnGithub } from './config';
import { setMeta } from './db';
import { ask } from './ai/model';
import { api } from './connectors/http';
import { requireScraper, scraperState } from './connectors/github';
import { calendarBusy, googleAccount } from './connectors/google';
import { googleNews, search, techCrunch } from './connectors/sources';

export type Result = { name: string; ok: boolean; note: string };
export async function testAccounts(): Promise<Result[]> {
  const t = async (name: string, on: boolean, fn: () => Promise<string>): Promise<Result> => {
    if (!on) return { name, ok: false, note: 'Not connected' };
    try { return { name, ok: true, note: await fn() }; } catch (e) { return { name, ok: false, note: String((e as Error).message).slice(0, 200) }; }
  };
  const r = await Promise.all([
    ...(scrapesOnGithub() ? [t('GitHub Actions', true, async () => { requireScraper(); return scraperState(); })] : []),
    t('TechCrunch', true, async () => `${(await techCrunch()).length} funding articles in the feed`),
    t('Google News', true, async () => `${(await googleNews()).length} funding articles this week`),
    t('AI model', !!keys.anthropic() || !!keys.openai(), async () => { await ask(z.object({ ok: z.boolean() }), 'Reply with ok set to true.', 'Check', 1000); return 'Answered correctly'; }),
    t('Web search', !!keys.serper(), async () => `${(await search('Sprinto compliance', 3)).length} results`),
    t('Hunter', !!keys.hunter(), async () => { const a = await api('https://api.hunter.io/v2/account', { label: 'Hunter', headers: { 'X-API-KEY': keys.hunter() } }); return `Key works${a.data?.plan_name ? `, ${a.data.plan_name} plan` : ''}`; }),
    t('Google', !!(await googleAccount()), async () => `Calendar readable, ${(await calendarBusy(new Date(), new Date(Date.now() + 7 * 864e5))).length} busy blocks this week`),
    t('HubSpot', !!keys.hubspot(), async () => { await api('https://api.hubapi.com/crm/v3/objects/companies?limit=1', { label: 'HubSpot', headers: { authorization: `Bearer ${keys.hubspot()}` } }); return 'Companies readable'; }),
  ]);
  await setMeta('doctor', { at: new Date().toISOString(), results: r });
  return r;
}
