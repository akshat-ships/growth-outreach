import { afterAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = 'memory'; process.env.DEMO_DATABASE_URL = '';
import { closeDb, one } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { review } from '@/lib/agents/memory';
import { istDay } from '@/lib/rules/slots';

afterAll(closeDb);

describe('Needs you cards', () => {
  it('clears an old failure card once the same step works', async () => {
    // A discovery failure belongs to no company, like the Serper card.
    await review('failed:discovery.run', 'Discovery could not finish', 'Serper returned 403', { payload: { taskId: 999, taskType: 'discovery.run' } });
    await review('connect:AI model', 'Connect AI model to continue', 'key refused', { payload: { taskId: 998, taskType: 'discovery.run' } });
    const open = async () => (await one(`select count(*)::int n from reviews where resolved_at is null and (kind='failed:discovery.run' or kind like 'connect:%')`)).n;
    expect(await open()).toBe(2);
    await startRun('manual', istDay());
    await drain();
    expect(await open()).toBe(0);
    expect((await one(`select resolution from reviews where kind='failed:discovery.run'`)).resolution).toBe('Worked on a later try');
  });
  it('leaves other companies’ cards alone', async () => {
    const c = await one(`select id from companies order by id limit 1`);
    await review('failed:crm.sync', 'CRM operations could not finish', 'missing fields', { companyId: c.id, payload: { taskId: 1, taskType: 'crm.sync' } });
    await startRun('manual', istDay()); await drain();
    expect((await one(`select resolved_at from reviews where kind='failed:crm.sync'`)).resolved_at).toBeNull();
  });
});
