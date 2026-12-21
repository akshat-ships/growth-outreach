import { afterAll, beforeAll, describe, expect, it } from 'vitest';
process.env.APP_MODE = 'demo'; process.env.PGLITE_DIR = 'memory'; process.env.DEMO_DATABASE_URL = '';
import { closeDb, one } from '@/lib/db';
import { drain, startRun } from '@/lib/orchestrator';
import { approve } from '@/lib/agents/outreach';
import { getState, receive } from '@/lib/agents/agent';
import { istDay } from '@/lib/rules/slots';

const co = (name: string) => one('select * from companies where name=$1', [name]);
const lastOut = async (id: number) => one(`select * from messages where company_id=$1 and direction='out' order by id desc limit 1`, [id]);
let n = 0;
const reply = async (id: number, body: string) => { await receive(id, { subject: 'Re', body, providerId: `b${++n}`, threadId: `demo-${id}`, auto: false }); await drain(); return one('select * from companies where id=$1', [id]); };

beforeAll(async () => { await startRun('schedule', istDay()); await drain(); });
afterAll(closeDb);

describe('A time they accept is booked by code', () => {
  it('books the exact offered time and confirms it', async () => {
    const c = await co('Harborlane');
    const d = await one(`select * from messages where company_id=$1 and status='draft'`, [c.id]);
    await approve(d.id, d.subject, d.body); await drain();
    await reply(c.id, 'Sounds relevant, happy to talk.');
    const offered = (await getState(c.id)).times_proposed;
    expect(offered.length).toBe(3);
    expect((await reply(c.id, 'The second option works for me.')).status).toBe('meeting_booked');
    const m = await one(`select start_at from meetings where company_id=$1 and status='booked'`, [c.id]);
    expect(+m.start_at).toBe(+new Date(offered[1]));
    expect(await lastOut(c.id)).toMatchObject({ kind: 'confirm', status: 'sent' });
    const read = (await one(`select analysis from messages where company_id=$1 and direction='in' order by id desc limit 1`, [c.id])).analysis;
    expect(read.actions).toContain('book_meeting');
    expect(read.human).toBe(false);
  });
});
