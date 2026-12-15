import { query } from '../db/pool.js';

export interface SnapshotInput {
  assetId: string;
  priceUsd: number;
  change24hPct: number | null;
  source: string;
}

/** Persists each Price Aggregation Service poll so we keep a price history in PostgreSQL. */
export const snapshotsRepo = {
  /** Last real (CoinGecko) price per asset: used to restore quotes when CoinGecko is unreachable at boot. */
  async latestReal(): Promise<Array<{ assetId: string; priceUsd: number; change24hPct: number; capturedAt: string }>> {
    const rows = await query<any>(
      `SELECT s.asset_id, s.price_usd, s.change_24h_pct, s.captured_at
         FROM price_snapshots s
         JOIN (SELECT asset_id, MAX(id) AS id FROM price_snapshots WHERE source = 'coingecko' GROUP BY asset_id) last
           ON last.id = s.id`,
    );
    return rows.map((r) => ({
      assetId: r.asset_id,
      priceUsd: Number(r.price_usd),
      change24hPct: Number(r.change_24h_pct ?? 0),
      capturedAt: new Date(r.captured_at).toISOString(),
    }));
  },

  async insertMany(snapshots: SnapshotInput[]): Promise<void> {
    for (const s of snapshots) {
      await query(
        `INSERT INTO price_snapshots (asset_id, price_usd, change_24h_pct, source) VALUES ($1, $2, $3, $4)`,
        [s.assetId, s.priceUsd, s.change24hPct, s.source],
      );
    }
  },
};
