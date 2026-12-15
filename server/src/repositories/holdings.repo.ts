import { forUpdate, query, type QueryFn } from '../db/pool.js';

export interface HoldingRow {
  assetId: string;
  symbol: string;
  name: string;
  quantity: number;
  avgBuyPrice: number;
}

/** Data access for user-owned quantities (PostgreSQL `holdings` table). */
export const holdingsRepo = {
  async findByUser(userId: number): Promise<HoldingRow[]> {
    const rows = await query<any>(
      `SELECT h.asset_id, a.symbol, a.name, h.quantity, h.avg_buy_price
         FROM holdings h JOIN assets a ON a.id = h.asset_id
        WHERE h.user_id = $1 AND h.quantity > 0
        ORDER BY a.symbol`,
      [userId],
    );
    return rows.map((r) => ({
      assetId: r.asset_id,
      symbol: r.symbol,
      name: r.name,
      quantity: Number(r.quantity),
      avgBuyPrice: Number(r.avg_buy_price),
    }));
  },

  async findOne(userId: number, assetId: string): Promise<HoldingRow | undefined> {
    return (await this.findByUser(userId)).find((h) => h.assetId === assetId);
  },

  /** Reads one holding and locks its row until the surrounding transaction ends. */
  async findForUpdate(q: QueryFn, userId: number, assetId: string): Promise<{ quantity: number; avgBuyPrice: number } | undefined> {
    const rows = await q<any>(
      `SELECT quantity, avg_buy_price FROM holdings WHERE user_id = $1 AND asset_id = $2 ${forUpdate()}`,
      [userId, assetId],
    );
    return rows[0] ? { quantity: Number(rows[0].quantity), avgBuyPrice: Number(rows[0].avg_buy_price) } : undefined;
  },

  async upsert(userId: number, assetId: string, quantity: number, avgBuyPrice: number, q: QueryFn = query): Promise<void> {
    await q(
      `INSERT INTO holdings (user_id, asset_id, quantity, avg_buy_price, updated_at)
            VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (user_id, asset_id)
       DO UPDATE SET quantity = EXCLUDED.quantity, avg_buy_price = EXCLUDED.avg_buy_price, updated_at = now()`,
      [userId, assetId, quantity, avgBuyPrice],
    );
  },
};
