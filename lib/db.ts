import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { SCHEMA, VERSION } from './schema';
import { mode, onVercel } from './config';

type Runner = { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> };
type Driver = Runner & { tx: <T>(fn: (r: Runner) => Promise<T>) => Promise<T>; close: () => Promise<void> };

const g = globalThis as unknown as { __gops?: Promise<Driver> };
const current = new AsyncLocalStorage<Runner>();

async function open(): Promise<Driver> {
  // Demo data never goes into the live database, even when its address is set.
  const name = mode() === 'demo' ? 'DEMO_DATABASE_URL' : 'DATABASE_URL', url = (process.env[name] ?? '').trim();
  let d: Driver;
  if (url) {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: url, max: 5 });
    d = {
      query: (s, p) => pool.query(s, p),
      close: () => pool.end(),
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          const r = await fn(c);
          await c.query('commit');
          return r;
        } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
      },
    };
  } else {
    if (onVercel()) throw new Error(name + ' is not set. On Vercel the app needs a hosted Postgres database.');
    const { PGlite } = await import('@electric-sql/pglite');
    let dir: string | undefined;
    if (process.env.PGLITE_DIR !== 'memory') {
      dir = process.env.PGLITE_DIR || path.join(process.cwd(), '.data', mode());
      mkdirSync(dir, { recursive: true });
    }
    const { vector } = await import('@electric-sql/pglite-pgvector');
    const p = new PGlite({ ...(dir ? { dataDir: dir } : {}), extensions: { vector } });
    await p.waitReady;
    d = {
      // PGlite's extended protocol takes one statement at a time
      query: async (s, a) => (a ? p.query(s, a) : { rows: (await p.exec(s)).at(-1)?.rows ?? [] }) as any,
      close: () => p.close(),
      tx: (fn) => p.transaction((t) => fn({
        query: async (s, a) => (a ? t.query(s, a) : { rows: (await t.exec(s)).at(-1)?.rows ?? [] }) as any,
      })) as any,
    };
  }
  await d.tx(async (t) => {
    await t.query('select pg_advisory_xact_lock(740011)');
    await t.query('create table if not exists meta (key text primary key, value jsonb not null)');
    const v = (await t.query(`select value from meta where key='schema'`, [])).rows[0]?.value;
    if (v !== undefined && v !== VERSION) {
      if (mode() === 'live') throw new Error(`The database was made by an older version (${v}). Reset it, or ask for a migration.`);
      await t.query('drop schema public cascade; create schema public'); // demo data is disposable
      await t.query('create table meta (key text primary key, value jsonb not null)');
    }
    await t.query(SCHEMA);
    await t.query(`insert into meta(key, value) values ('schema', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(VERSION)]);
    await t.query(`insert into meta(key, value) values ('mode', $1) on conflict do nothing`, [JSON.stringify(mode())]);
    const made = (await t.query(`select value from meta where key='mode'`, [])).rows[0].value;
    if (made !== mode()) {
      throw new Error(`This database was created in ${made} mode but APP_MODE is ${mode()}. Use a separate database for each.`);
    }
    await t.query(SEED);
  });
  return d;
}

const SEED = `
insert into rules(kind, text, origin) values
 ('instruction','Open with a specific observation about their company, never a generic line.','brief'),
 ('instruction','Do not mention Sprinto until the business challenge is set up.','brief'),
 ('instruction','End with one short question, 14 words or fewer.','brief'),
 ('instruction','Never state prices, discounts, guarantees, customer names or results that are not in the approved product facts.','brief')
on conflict (kind, text) do nothing;`;

function driver() {
  if (!g.__gops) {
    g.__gops = open();
    g.__gops.catch(() => { g.__gops = undefined; });
  }
  return g.__gops;
}

export async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const r = current.getStore() ?? (await driver());
  return (await r.query(sql, params)).rows as T[];
}
export async function one<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}
/** Run fn in a transaction. Every q() inside it, at any depth, uses that transaction. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (current.getStore()) return fn();
  return (await driver()).tx((r) => current.run(r, fn));
}
export async function closeDb() { const d = await g.__gops; g.__gops = undefined; await d?.close(); }
export const j = (v: unknown) => JSON.stringify(v ?? null);

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await one<{ value: T }>('select value from meta where key=$1', [key]))?.value;
}
export async function setMeta(key: string, value: unknown) {
  await q('insert into meta(key,value) values($1,$2) on conflict(key) do update set value=excluded.value', [key, j(value)]);
}
