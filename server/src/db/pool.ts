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
export let dbMode: 'postgres' | 'pg-mem' = 'pg-mem';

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
    try {
      const pgPool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
      await pgPool.query('SELECT 1');
      pool = pgPool;
      dbMode = 'postgres';
    } catch (err) {
      console.warn(`[db] PostgreSQL unreachable (${(err as Error).message}); falling back to in-memory pg-mem`);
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
