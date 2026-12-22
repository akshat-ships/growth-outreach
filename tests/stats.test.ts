import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = 'memory'; process.env.DEMO_DATABASE_URL = '';
import { closeDb, one, q } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve } from '@/lib/agents/outreach';
import { receive } from '@/lib/agents/agent';
import { countTokens, forStep, rupees } from '@/lib/ai/usage';
import { costs, counters, disagreements } from '@/lib/stats';
import { settings } from '@/lib/settings';
import { istDay } from '@/lib/rules/slots';

let n = 0, ids: number[] = [];
const reply = async (id: number, body: string) => { await receive(id, { subject: 'Re', body, providerId: `s${++n}`, threadId: `demo-${id}` }); await drain(); };
beforeAll(async () => { await startRun('manual', istDay()); await drain(); });
afterAll(closeDb);

describe('live page numbers', () => {
  it('names the company in every first email subject', async () => {
    const d = await q(`select m.*, c.name from messages m join companies c on c.id=m.company_id where m.status='draft' and m.kind='intro' order by m.id`);
    expect(d.length).toBeGreaterThanOrEqual(3);
    for (const m of d) expect(m.subject).toContain(m.name);
    for (const m of d.slice(0, 2)) { await approve(m.id, m.subject, m.body); ids.push(m.company_id); }
    await drain();
  });
  it('times answers and shows only words they wrote', async () => {
    await reply(ids[0], 'Sounds interesting, happy to talk.');
    const c = await counters();
    expect(c).toMatchObject({ sent: 3, replies: 1, meetings: 0, timed: 1 });
    expect(c.seconds).toBeGreaterThanOrEqual(0);
    const m = await one(`select * from messages where company_id=$1 and direction='in'`, [ids[0]]);
    expect(m.body).toContain(m.analysis.quote);
  });
  it('logs when it chose not to reply', async () => {
    await reply(ids[1], 'No thanks, not interested.');
    expect(await one(`select 1 x from activity where company_id=$1 and text like 'Chose not to reply: they said no%'`, [ids[1]])).toBeTruthy();
    expect(await one(`select 1 x from messages where company_id=$1 and direction='out' and approved_by='agent'`, [ids[1]])).toBeUndefined();
  });
  it('compares early and late disagreement only with enough drafts', async () => {
    expect(await disagreements()).toMatchObject({ average: 0, early: null });
  });
  it('prices AI calls from the saved rates', async () => {
    expect(rupees(1e6, 1e6, { priceIn: 0, priceOut: 0 })).toBeNull();
    await forStep('reply.process', ids[0], () => countTokens({ prompt_tokens: 1000, completion_tokens: 200 }));
    await countTokens(undefined);
    expect(await one('select * from ai_usage')).toMatchObject({ step: 'reply.process', company_id: ids[0], tokens_in: 1000, tokens_out: 200 });
    expect((await costs({ ...(await settings()), priceIn: 100, priceOut: 500 })).total).toBeCloseTo(0.2);
  });
});
