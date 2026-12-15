import { z } from 'zod';
import { holdingsRepo } from '../repositories/holdings.repo.js';
import { AppError } from '../utils/errors.js';
import { pctChange, round } from '../utils/math.js';
import { coingecko } from './coingecko.client.js';
import { priceAggregator } from './priceAggregator.service.js';

export const benchmarkQuerySchema = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d), 'days must be 7, 30 or 90').default(30) });

const BENCHMARKS = [
  { id: 'bitcoin', label: 'BTC' },
  { id: 'ethereum', label: 'ETH' },
] as const;

/** Past daily closes never change, so history is cached for hours; today's point uses the live price. */
const CACHE_TTL_MS = 6 * 60 * 60_000;
const cache = new Map<string, { expires: number; prices: Map<string, number> }>();

/** Daily closes keyed by UTC date (YYYY-MM-DD); cached because history changes slowly. */
const isCached = (coinId: string, days: number) => (cache.get(`${coinId}:${days}`)?.expires ?? 0) > Date.now();

async function dailyPrices(coinId: string, days: number): Promise<Map<string, number>> {
  const key = `${coinId}:${days}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.prices;
  const { prices } = await coingecko.getMarketChart(coinId, days, 'daily');
  const byDay = new Map<string, number>();
  for (const [ts, price] of prices) byDay.set(new Date(ts).toISOString().slice(0, 10), price); // last value of a day wins
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, prices: byDay });
  return byDay;
}

/** Largest peak-to-trough fall of an index series, in percent (negative number). */
export function maxDrawdownPct(values: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    worst = Math.min(worst, pctChange(peak, v));
  }
  return worst;
}

/**
 * Historical benchmark: replays the user's CURRENT holdings over the last N days
 * (value_d = Σ quantity × close_d), normalises everything to 100 and compares with
 * simply holding BTC or ETH over the same window.
 */
export async function getBenchmark(userId: number, days: number) {
  const holdings = await holdingsRepo.findByUser(userId);
  if (!holdings.length) throw new AppError(400, 'Portfolio is empty');

  const ids = [...new Set([...holdings.map((h) => h.assetId), ...BENCHMARKS.map((b) => b.id)])];
  const series = new Map<string, Map<string, number>>();
  try {
    for (const id of ids) series.set(id, await dailyPrices(id, days)); // sequential: gentle on the rate limit
  } catch (err) {
    throw new AppError(503, `Historical data temporarily unavailable (${(err as Error).message}). Try again in a minute.`);
  }

  // End the series at "now": today's point comes from the live 60 s price feed.
  const today = new Date().toISOString().slice(0, 10);
  for (const id of ids) {
    const quote = priceAggregator.getQuote(id);
    if (quote && !quote.simulated) series.get(id)!.set(today, quote.priceUsd); // never mix simulated prices into real history
  }

  // Only use dates where every asset has a price.
  const dates = [...series.get('bitcoin')!.keys()].filter((d) => ids.every((id) => series.get(id)!.has(d))).sort();
  if (dates.length < 2) throw new AppError(503, 'Not enough overlapping history to build a benchmark');

  const portfolioValues = dates.map((d) => holdings.reduce((acc, h) => acc + h.quantity * series.get(h.assetId)!.get(d)!, 0));
  const index = (values: number[]) => values.map((v) => round((v / values[0]) * 100, 2));

  const portfolioIndex = index(portfolioValues);
  const benchIdx = Object.fromEntries(BENCHMARKS.map((b) => [b.label, index(dates.map((d) => series.get(b.id)!.get(d)!))]));

  const ret = (idx: number[]) => round(idx[idx.length - 1] - 100, 2);
  const portfolioReturn = ret(portfolioIndex);
  const btcReturn = ret(benchIdx.BTC);
  const ethReturn = ret(benchIdx.ETH);

  return {
    days,
    points: dates.map((date, i) => ({
      date,
      portfolio: portfolioIndex[i],
      btc: benchIdx.BTC[i],
      eth: benchIdx.ETH[i],
      portfolioValueUsd: round(portfolioValues[i]),
    })),
    returns: { portfolioPct: portfolioReturn, btcPct: btcReturn, ethPct: ethReturn },
    alphaVsBtcPct: round(portfolioReturn - btcReturn, 2),
    alphaVsEthPct: round(portfolioReturn - ethReturn, 2),
    maxDrawdownPct: { portfolio: round(maxDrawdownPct(portfolioIndex)), btc: round(maxDrawdownPct(benchIdx.BTC)), eth: round(maxDrawdownPct(benchIdx.ETH)) },
    methodology: 'Current holdings valued at each daily close, normalised to 100 at the start of the window.',
  };
}

/**
 * Pre-fetches daily history for the default 30-day window in the background, one coin every
 * few seconds, so the first benchmark request is served from cache without tripping CoinGecko's
 * free-tier rate limit.
 */
export async function warmBenchmarkCache(userId: number, days = 30, spacingMs = 15_000): Promise<void> {
  const holdings = await holdingsRepo.findByUser(userId);
  const ids = [...new Set([...BENCHMARKS.map((b) => b.id), ...holdings.map((h) => h.assetId)])];
  // Several passes so coins skipped during a rate-limit cool-down are retried later.
  for (let pass = 0; pass < 5; pass++) {
    const pending = ids.filter((id) => !isCached(id, days));
    if (!pending.length) break;
    for (const id of pending) {
      try {
        await dailyPrices(id, days);
      } catch (err) {
        console.warn(`[benchmark] warm-up for ${id} deferred: ${(err as Error).message}`);
      }
      await new Promise((r) => setTimeout(r, spacingMs));
    }
  }
  console.log(`[benchmark] history cache warm-up finished (${ids.filter((id) => isCached(id, days)).length}/${ids.length} coins)`);
}
