import { query } from '../db/pool.js';

export interface SnapshotInput {
  assetId: string;
  priceUsd: number;
  change24hPct: number | null;
  source: string;
}

/** Persists each Price Aggregation Service poll so we keep a price history in PostgreSQL. */
export const snapshotsRepo = {
  async insertMany(snapshots: SnapshotInput[]): Promise<void> {
    for (const s of snapshots) {
      await query(
        `INSERT INTO price_snapshots (asset_id, price_usd, change_24h_pct, source) VALUES ($1, $2, $3, $4)`,
        [s.assetId, s.priceUsd, s.change24hPct, s.source],
      );
    }
  },
};
