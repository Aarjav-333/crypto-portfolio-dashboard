import { query, withTransaction } from '../db/pool.js';

export interface TargetRow {
  assetId: string;
  targetPct: number;
}

/** Saved "Target Allocation" percentages per user. */
export const targetsRepo = {
  async findByUser(userId: number): Promise<TargetRow[]> {
    const rows = await query<any>(`SELECT asset_id, target_pct FROM target_allocations WHERE user_id = $1`, [userId]);
    return rows.map((r) => ({ assetId: r.asset_id, targetPct: Number(r.target_pct) }));
  },

  /** Atomic replace: concurrent saves can't interleave their DELETE/INSERTs. */
  async replaceAll(userId: number, targets: TargetRow[]): Promise<void> {
    await withTransaction(async (q) => {
      await q(`DELETE FROM target_allocations WHERE user_id = $1`, [userId]);
      for (const t of targets) {
        await q(`INSERT INTO target_allocations (user_id, asset_id, target_pct) VALUES ($1, $2, $3)`, [userId, t.assetId, t.targetPct]);
      }
    });
  },
};
