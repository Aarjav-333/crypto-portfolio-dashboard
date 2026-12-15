import { z } from 'zod';
import { config } from '../config/env.js';
import { targetsRepo } from '../repositories/targets.repo.js';
import { AppError } from '../utils/errors.js';
import { round, sum } from '../utils/math.js';
import { getValuation, type Position } from './portfolio.service.js';

export const rebalanceRequestSchema = z.object({
  targets: z
    .array(z.object({ assetId: z.string().min(1), targetPct: z.number().min(0).max(100) }))
    .min(1, 'At least one target is required'),
  toleranceBandPct: z.number().min(0).max(25).optional(),
  feePct: z.number().min(0).max(5).optional(),
  /** Persist the targets to PostgreSQL. */
  save: z.boolean().optional(),
});
export type RebalanceRequest = z.infer<typeof rebalanceRequestSchema>;

export type TradeAction = 'BUY' | 'SELL' | 'HOLD';

export interface RebalanceRow {
  assetId: string;
  symbol: string;
  name: string;
  priceUsd: number;
  currentQty: number;
  currentValueUsd: number;
  actualPct: number;
  targetPct: number;
  /** actual − target, in percentage points. Positive = overweight. */
  driftPct: number;
  action: TradeAction;
  /** True for BUY/SELL rows: the UI highlights these in yellow. */
  needsAction: boolean;
  tradeQty: number;
  tradeValueUsd: number;
  feeUsd: number;
  postTradeQty: number;
  postTradeValueUsd: number;
  postTradePct: number;
}

/** Pure calculation core: no I/O, easy to unit test. */
export function computeRebalance(
  positions: Pick<Position, 'assetId' | 'symbol' | 'name' | 'priceUsd' | 'quantity' | 'valueUsd'>[],
  targets: Map<string, number>,
  toleranceBandPct: number,
  feePct: number,
) {
  const netWorth = sum(positions.map((p) => p.valueUsd));
  if (netWorth <= 0) throw new AppError(400, 'Portfolio has no value to rebalance');

  const rows: RebalanceRow[] = positions.map((p) => {
    const targetPct = targets.get(p.assetId) ?? 0;
    const actualPct = (p.valueUsd / netWorth) * 100;
    const drift = actualPct - targetPct;
    const targetValue = (netWorth * targetPct) / 100;
    const deltaValue = targetValue - p.valueUsd; // + buy, − sell
    const action: TradeAction = Math.abs(drift) <= toleranceBandPct ? 'HOLD' : deltaValue > 0 ? 'BUY' : 'SELL';
    const tradeValue = action === 'HOLD' ? 0 : Math.abs(deltaValue);
    const tradeQty = p.priceUsd > 0 ? tradeValue / p.priceUsd : 0;
    const postQty = action === 'BUY' ? p.quantity + tradeQty : action === 'SELL' ? p.quantity - tradeQty : p.quantity;
    return {
      assetId: p.assetId,
      symbol: p.symbol,
      name: p.name,
      priceUsd: p.priceUsd,
      currentQty: p.quantity,
      currentValueUsd: round(p.valueUsd),
      actualPct: round(actualPct),
      targetPct: round(targetPct),
      driftPct: round(drift),
      action,
      needsAction: action !== 'HOLD',
      tradeQty: round(tradeQty, 8),
      tradeValueUsd: round(tradeValue),
      feeUsd: round((tradeValue * feePct) / 100),
      postTradeQty: round(postQty, 8),
      postTradeValueUsd: round(postQty * p.priceUsd),
      postTradePct: 0, // filled below once the post-trade total is known
    };
  });

  const postTotal = sum(rows.map((r) => r.postTradeQty * r.priceUsd));
  rows.forEach((r) => (r.postTradePct = postTotal > 0 ? round(((r.postTradeQty * r.priceUsd) / postTotal) * 100) : 0));

  const totalBuy = sum(rows.filter((r) => r.action === 'BUY').map((r) => r.tradeValueUsd));
  const totalSell = sum(rows.filter((r) => r.action === 'SELL').map((r) => r.tradeValueUsd));
  const totalFees = sum(rows.map((r) => r.feeUsd));
  const maxDriftBefore = Math.max(...rows.map((r) => Math.abs(r.driftPct)));
  const maxDriftAfter = Math.max(...rows.map((r) => Math.abs(r.postTradePct - r.targetPct)));

  return {
    rows,
    summary: {
      netWorthBeforeUsd: round(netWorth),
      totalBuyUsd: round(totalBuy),
      totalSellUsd: round(totalSell),
      totalFeesUsd: round(totalFees),
      /** Sell proceeds − buy cost − fees. Negative means extra cash is needed to execute the plan. */
      netCashFlowUsd: round(totalSell - totalBuy - totalFees),
      netWorthAfterUsd: round(postTotal - totalFees + (totalSell - totalBuy)),
      turnoverPct: round(((totalBuy + totalSell) / 2 / netWorth) * 100),
      tradesRequired: rows.filter((r) => r.needsAction).length,
      maxDriftBeforePct: round(maxDriftBefore),
      maxDriftAfterPct: round(maxDriftAfter),
      toleranceBandPct,
      feePct,
    },
  };
}

/** Validates targets against the user's portfolio, then runs the simulation on live valuations. */
export async function simulateRebalance(userId: number, input: RebalanceRequest) {
  const req = rebalanceRequestSchema.parse(input);
  const valuation = await getValuation(userId);
  const unpriced = valuation.positions.filter((p) => !p.priced).map((p) => p.symbol);
  if (unpriced.length) throw new AppError(503, `No live price yet for ${unpriced.join(', ')}; try again after the next price update`);
  const held = new Set(valuation.positions.map((p) => p.assetId));

  const seen = new Set<string>();
  for (const t of req.targets) {
    if (seen.has(t.assetId)) throw new AppError(400, `Duplicate target for ${t.assetId}`);
    seen.add(t.assetId);
    if (!held.has(t.assetId)) throw new AppError(400, `Asset ${t.assetId} is not in the portfolio`);
  }
  const missing = [...held].filter((id) => !seen.has(id));
  if (missing.length) throw new AppError(400, `Missing target allocation for: ${missing.join(', ')}`);

  const totalTarget = round(sum(req.targets.map((t) => t.targetPct)), 4);
  if (Math.abs(totalTarget - 100) > 0.01) {
    throw new AppError(400, `Target allocations must add up to 100% (currently ${totalTarget}%)`, { totalTarget });
  }

  const result = computeRebalance(
    valuation.positions,
    new Map(req.targets.map((t) => [t.assetId, t.targetPct])),
    req.toleranceBandPct ?? config.rebalance.defaultToleranceBandPct,
    req.feePct ?? config.rebalance.defaultFeePct,
  );
  if (req.save) await targetsRepo.replaceAll(userId, req.targets);
  return { ...result, saved: Boolean(req.save), pricing: valuation.pricing };
}

/** Starting points for the target editor: saved targets, current weights and an equal-weight preset. */
export async function getTargetPresets(userId: number) {
  const valuation = await getValuation(userId);
  const saved = await targetsRepo.findByUser(userId);
  const ids = valuation.positions.map((p) => p.assetId);

  // Largest-remainder rounding so each preset sums to exactly 100.
  const toHundred = (values: number[]): number[] => {
    const floored = values.map((v) => Math.floor(v * 100) / 100);
    let remainder = round(100 - sum(floored), 2);
    const order = values.map((v, i) => ({ i, frac: v * 100 - Math.floor(v * 100) })).sort((a, b) => b.frac - a.frac);
    for (const { i } of order) {
      if (remainder <= 0) break;
      floored[i] = round(floored[i] + 0.01, 2);
      remainder = round(remainder - 0.01, 2);
    }
    return floored;
  };

  const current = toHundred(valuation.positions.map((p) => (p.valueUsd / (valuation.totals.netWorthUsd || 1)) * 100));
  const equal = toHundred(ids.map(() => 100 / (ids.length || 1)));
  const savedMap = new Map(saved.map((s) => [s.assetId, s.targetPct]));
  // Saved targets apply only if they cover exactly the assets held now (a sold-out asset invalidates them).
  const savedComplete = ids.length > 0 && saved.length === ids.length && ids.every((id) => savedMap.has(id));

  return {
    assets: valuation.positions.map((p, i) => ({
      assetId: p.assetId,
      symbol: p.symbol,
      name: p.name,
      currentPct: current[i],
      equalWeightPct: equal[i],
      savedPct: savedComplete ? savedMap.get(p.assetId)! : null,
    })),
    hasSavedTargets: savedComplete,
    defaults: { toleranceBandPct: config.rebalance.defaultToleranceBandPct, feePct: config.rebalance.defaultFeePct },
  };
}
