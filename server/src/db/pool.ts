import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import pgMem from 'pg-mem';
import { config, TRACKED_COINS } from '../config/env.js';

type QueryResult<T> = { rows: T[]; rowCount: number | null };
interface Queryable {
  query(text: string, params?: unknown[]): Promise<QueryResult<any>>;
}

let pool: Queryable | null = null;
let pgPool: pg.Pool | null = null;
export let dbMode: 'postgres' | 'pg-mem' = 'pg-mem';

export type QueryFn = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

const here = path.dirname(fileURLToPath(import.meta.url));

/** Thin query helper used by all repositories. */
export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (!pool) throw new Error('Database not initialised');
  const result = await pool.query(text, params);
  return result.rows as T[];
}

/**
 * Connects to PostgreSQL (DATABASE_URL). If it is not configured or unreachable we fall back to
 * pg-mem, an in-memory PostgreSQL engine that runs the same SQL, so the app always boots.
 */
export async function initDb(): Promise<void> {
  if (config.databaseUrl) {
    const candidate = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
    // Without this listener an idle-client error (DB restart, network blip) would crash the process.
    candidate.on('error', (err) => console.warn(`[db] idle client error: ${err.message}`));
    try {
      await candidate.query('SELECT 1');
      pool = pgPool = candidate;
      dbMode = 'postgres';
    } catch (err) {
      console.warn(`[db] PostgreSQL unreachable (${(err as Error).message}); falling back to in-memory pg-mem`);
      await candidate.end().catch(() => undefined);
    }
  }
  if (!pool) {
    const mem = pgMem.newDb();
    const { Pool } = mem.adapters.createPg();
    pool = new Pool();
    dbMode = 'pg-mem';
  }
  await migrate();
  await seed();
  console.log(`[db] ready (mode=${dbMode})`);
}

/**
 * Runs `fn` in one transaction on a dedicated connection (BEGIN/COMMIT, ROLLBACK on error).
 * The pg-mem fallback has no row locks, so there transactional blocks are serialised in-process.
 */
let memTxQueue: Promise<void> = Promise.resolve();

export async function withTransaction<T>(fn: (q: QueryFn) => Promise<T>): Promise<T> {
  if (!pgPool) {
    const run = memTxQueue.then(() => fn(query));
    memTxQueue = run.then(() => undefined, () => undefined);
    return run;
  }
  const client = await pgPool.connect();
  const q: QueryFn = async (text, params = []) => (await client.query(text, params)).rows;
  try {
    await client.query('BEGIN');
    const result = await fn(q);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Row lock for read-modify-write in a transaction (pg-mem does not support FOR UPDATE). */
export const forUpdate = () => (dbMode === 'postgres' ? 'FOR UPDATE' : '');

async function migrate(): Promise<void> {
  const sql = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');
  const statements = sql
    .split(';')
    .map((s) => s.replace(/--.*$/gm, '').trim())
    .filter(Boolean);
  for (const statement of statements) await query(statement);
}

/** Seeds the demo user, tracked assets and a starter portfolio (only when empty). */
async function seed(): Promise<void> {
  await query(`INSERT INTO users (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [config.demoUserId, 'Demo Trader']);
  for (const coin of TRACKED_COINS) {
    await query(`INSERT INTO assets (id, symbol, name) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`, [
      coin.id,
      coin.symbol,
      coin.name,
    ]);
  }
  const existing = await query<{ count: string }>(`SELECT COUNT(*) AS count FROM holdings WHERE user_id = $1`, [config.demoUserId]);
  if (Number(existing[0]?.count ?? 0) > 0) return;

  const starter: Array<[string, number, number]> = [
    ['bitcoin', 0.25, 38500],
    ['ethereum', 5, 1650],
    ['solana', 80, 48],
    ['binancecoin', 6, 470],
    ['cardano', 12000, 0.15],
    ['dogecoin', 30000, 0.038],
  ];
  for (const [assetId, qty, avg] of starter) {
    await query(`INSERT INTO holdings (user_id, asset_id, quantity, avg_buy_price) VALUES ($1, $2, $3, $4)`, [
      config.demoUserId,
      assetId,
      qty,
      avg,
    ]);
  }
}
