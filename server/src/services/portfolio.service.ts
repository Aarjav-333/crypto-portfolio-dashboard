import { z } from 'zod';
import { findCoin } from '../config/env.js';
import { withTransaction } from '../db/pool.js';
import { holdingsRepo } from '../repositories/holdings.repo.js';
import { AppError } from '../utils/errors.js';
import { priceDecimals, round, sum } from '../utils/math.js';
import { priceAggregator } from './priceAggregator.service.js';

export interface Position {
  assetId: string;
  symbol: string;
  name: string;
  image: string | null;
  quantity: number;
  avgBuyPrice: number;
  priceUsd: number;
  valueUsd: number;
  costBasisUsd: number;
  pnlUsd: number;
  pnlPct: number;
  change24hPct: number;
  dayChangeUsd: number;
  allocationPct: number;
  trend: 'gain' | 'loss' | 'flat';
  /** False when no price is available yet: excluded from totals, never shown as a -100% loss. */
  priced: boolean;
}

export interface PortfolioValuation {
  positions: Position[];
  totals: {
    netWorthUsd: number;
    costBasisUsd: number;
    pnlUsd: number;
    pnlPct: number;
    dayChangeUsd: number;
    dayChangePct: number;
    assetCount: number;
    unpricedSymbols: string[];
    bestPerformer: { symbol: string; pnlPct: number } | null;
    worstPerformer: { symbol: string; pnlPct: number } | null;
  };
  pricing: ReturnType<typeof priceAggregator.getStatus>;
}

/**
 * Portfolio Valuation Engine.
 * Cross-references user-owned quantities in PostgreSQL with the live price feed held by the
 * Price Aggregation Service: value = quantity × live price; P&L against the average buy price.
 */
export async function getValuation(userId: number): Promise<PortfolioValuation> {
  const holdings = await holdingsRepo.findByUser(userId);
  const prices = priceAggregator.getPriceMap();

  const raw = holdings.map((h) => {
    const quote = prices.get(h.assetId);
    const priced = Boolean(quote && quote.priceUsd > 0);
    const price = priced ? quote!.priceUsd : 0;
    const value = h.quantity * price;
    const cost = h.quantity * h.avgBuyPrice;
    const change24 = quote?.change24hPct ?? 0;
    // Value 24h ago = value / (1 + change) → today's USD move for this position.
    const dayChange = value - value / (1 + change24 / 100);
    return { h, quote, price, value, cost, change24, dayChange, priced };
  });

  const netWorth = sum(raw.map((r) => r.value));
  const totalCost = sum(raw.filter((r) => r.priced).map((r) => r.cost)); // unknown value → keep its cost out of P&L
  const totalDayChange = sum(raw.map((r) => r.dayChange));

  const positions: Position[] = raw.map(({ h, quote, price, value, cost, change24, dayChange, priced }) => {
    const pnl = priced ? value - cost : 0;
    const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
    return {
      assetId: h.assetId,
      symbol: h.symbol,
      name: h.name,
      image: quote?.image ?? null,
      quantity: h.quantity,
      avgBuyPrice: h.avgBuyPrice,
      priceUsd: round(price, priceDecimals(price)),
      valueUsd: round(value),
      costBasisUsd: round(cost),
      pnlUsd: round(pnl),
      pnlPct: round(pnlPct),
      change24hPct: round(change24),
      dayChangeUsd: round(dayChange),
      allocationPct: netWorth > 0 ? round((value / netWorth) * 100) : 0,
      trend: pnl > 0 ? 'gain' : pnl < 0 ? 'loss' : 'flat',
      priced,
    };
  });
  positions.sort((a, b) => b.valueUsd - a.valueUsd);

  const byPnl = positions.filter((p) => p.priced).sort((a, b) => b.pnlPct - a.pnlPct);
  const totalPnl = netWorth - totalCost;
  const prevNetWorth = netWorth - totalDayChange;

  return {
    positions,
    totals: {
      netWorthUsd: round(netWorth),
      costBasisUsd: round(totalCost),
      pnlUsd: round(totalPnl),
      pnlPct: totalCost > 0 ? round((totalPnl / totalCost) * 100) : 0,
      dayChangeUsd: round(totalDayChange),
      dayChangePct: prevNetWorth > 0 ? round((totalDayChange / prevNetWorth) * 100) : 0,
      assetCount: positions.length,
      unpricedSymbols: positions.filter((p) => !p.priced).map((p) => p.symbol),
      bestPerformer: byPnl[0] ? { symbol: byPnl[0].symbol, pnlPct: byPnl[0].pnlPct } : null,
      worstPerformer: byPnl.at(-1) ? { symbol: byPnl.at(-1)!.symbol, pnlPct: byPnl.at(-1)!.pnlPct } : null,
    },
    pricing: priceAggregator.getStatus(),
  };
}

export const tradeSchema = z.object({
  side: z.enum(['buy', 'sell']),
  quantity: z.number().positive('Quantity must be greater than 0'),
  /** Execution price; defaults to the live price. */
  priceUsd: z.number().positive().optional(),
});

/**
 * Records a buy or sell against a holding. Buys update the weighted-average cost basis;
 * sells may not exceed the quantity held.
 */
export async function recordTrade(userId: number, assetIdOrSymbol: string, input: z.infer<typeof tradeSchema>) {
  const coin = findCoin(assetIdOrSymbol);
  if (!coin) throw new AppError(404, `Unknown asset "${assetIdOrSymbol}"`);
  const { side, quantity } = tradeSchema.parse(input);
  const quote = priceAggregator.getQuote(coin.id);
  const livePrice = quote && !quote.simulated ? quote.priceUsd : undefined; // simulated prices never set a trade price
  const price = input.priceUsd ?? livePrice;
  if (!price) {
    throw new AppError(503, `No live price for ${coin.symbol} right now; give an explicit price, e.g. "buy 1 ${coin.symbol} at 45000"`);
  }

  // Read-modify-write inside one transaction with a row lock, so concurrent trades can't lose updates.
  const { newQty, newAvg } = await withTransaction(async (q) => {
    const existing = await holdingsRepo.findForUpdate(q, userId, coin.id);
    const heldQty = existing?.quantity ?? 0;
    const heldAvg = existing?.avgBuyPrice ?? 0;
    let qty: number;
    let avg: number;
    if (side === 'buy') {
      qty = heldQty + quantity;
      avg = (heldQty * heldAvg + quantity * price) / qty;
    } else {
      if (quantity > heldQty + 1e-12) {
        throw new AppError(400, `Cannot sell ${quantity} ${coin.symbol}: only ${heldQty} held`);
      }
      qty = heldQty - quantity;
      avg = heldAvg; // selling does not change the average cost of the remaining units
    }
    await holdingsRepo.upsert(userId, coin.id, round(qty, 10), round(avg, 8), q);
    return { newQty: qty, newAvg: avg };
  });
  return { assetId: coin.id, symbol: coin.symbol, side, quantity, priceUsd: price, newQuantity: round(newQty, 10), newAvgBuyPrice: round(newAvg, 8) };
}
