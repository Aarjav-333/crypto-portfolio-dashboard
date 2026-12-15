import { query } from '../db/pool.js';

export type AlertDirection = 'above' | 'below';
export type AlertStatus = 'active' | 'triggered' | 'dismissed';

export interface AlertRow {
  id: number;
  assetId: string;
  symbol: string;
  direction: AlertDirection;
  targetPrice: number;
  status: AlertStatus;
  sourceText: string | null;
  createdAt: string;
  triggeredAt: string | null;
  triggeredPrice: number | null;
}

const mapRow = (r: any): AlertRow => ({
  id: Number(r.id),
  assetId: r.asset_id,
  symbol: r.symbol,
  direction: r.direction,
  targetPrice: Number(r.target_price),
  status: r.status,
  sourceText: r.source_text ?? null,
  createdAt: new Date(r.created_at).toISOString(),
  triggeredAt: r.triggered_at ? new Date(r.triggered_at).toISOString() : null,
  triggeredPrice: r.triggered_price == null ? null : Number(r.triggered_price),
});

const SELECT = `SELECT p.*, a.symbol FROM price_alerts p JOIN assets a ON a.id = p.asset_id`;

export const alertsRepo = {
  async findByUser(userId: number): Promise<AlertRow[]> {
    const rows = await query<any>(`${SELECT} WHERE p.user_id = $1 AND p.status <> 'dismissed' ORDER BY p.id DESC`, [userId]);
    return rows.map(mapRow);
  },

  async findActive(): Promise<Array<AlertRow & { userId: number }>> {
    const rows = await query<any>(`${SELECT} WHERE p.status = 'active'`);
    return rows.map((r) => ({ ...mapRow(r), userId: Number(r.user_id) }));
  },

  async create(userId: number, assetId: string, direction: AlertDirection, targetPrice: number, sourceText: string | null): Promise<AlertRow> {
    const rows = await query<any>(
      `INSERT INTO price_alerts (user_id, asset_id, direction, target_price, source_text)
            VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, assetId, direction, targetPrice, sourceText],
    );
    const created = await query<any>(`${SELECT} WHERE p.id = $1`, [rows[0].id]);
    return mapRow(created[0]);
  },

  /** Guarded by status so an alert dismissed or deleted mid-poll is not resurrected. Returns true if updated. */
  async markTriggered(id: number, price: number): Promise<boolean> {
    const rows = await query<any>(
      `UPDATE price_alerts SET status = 'triggered', triggered_at = now(), triggered_price = $2
        WHERE id = $1 AND status = 'active' RETURNING id`,
      [id, price],
    );
    return rows.length > 0;
  },

  async setStatus(userId: number, id: number, status: AlertStatus): Promise<boolean> {
    const rows = await query<any>(`UPDATE price_alerts SET status = $3 WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId, status]);
    return rows.length > 0;
  },

  async remove(userId: number, id: number): Promise<boolean> {
    const rows = await query<any>(`DELETE FROM price_alerts WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]);
    return rows.length > 0;
  },
};
