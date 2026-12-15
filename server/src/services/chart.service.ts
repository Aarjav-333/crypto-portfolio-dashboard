import { findCoin } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { pctChange, priceDecimals, round } from '../utils/math.js';
import { coingecko } from './coingecko.client.js';
import { priceAggregator } from './priceAggregator.service.js';

export const CHART_INTERVALS = ['1H', '24H', '1W', '1M'] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number];

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

interface IntervalSpec {
  days: number;
  mode: 'ohlc' | 'ticks';
  ttlMs: number;
  /** For 'ticks' mode: window of history and candle width built server-side. */
  windowMs?: number;
  bucketMs?: number;
}

/**
 * 1H  → CoinGecko gives no sub-30-min OHLC on the free tier, so we fetch ~5-minute price ticks
 *       (market_chart, days=1) and aggregate the last hour into 5-minute candles ourselves.
 * 24H → native OHLC, 30-minute candles. 1W / 1M → native OHLC, 4-hour candles.
 */
const SPECS: Record<ChartInterval, IntervalSpec> = {
  '1H': { days: 1, mode: 'ticks', ttlMs: 60_000, windowMs: 60 * 60_000, bucketMs: 5 * 60_000 },
  '24H': { days: 1, mode: 'ohlc', ttlMs: 60_000 },
  '1W': { days: 7, mode: 'ohlc', ttlMs: 5 * 60_000 },
  '1M': { days: 30, mode: 'ohlc', ttlMs: 10 * 60_000 },
};

const cache = new Map<string, { expires: number; candles: Candle[]; source: 'coingecko' | 'simulated' }>();

/** Groups raw [timestamp, price] ticks into fixed-width OHLC buckets. */
export function buildCandlesFromTicks(ticks: Array<[number, number]>, bucketMs: number): Candle[] {
  const buckets = new Map<number, number[]>();
  for (const [ts, price] of ticks) {
    const key = Math.floor(ts / bucketMs) * bucketMs;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(price);
  }
  const candles: Candle[] = [];
  let prevClose: number | null = null;
  for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
    const prices = buckets.get(key)!;
    const open = prevClose ?? prices[0];
    const close = prices[prices.length - 1];
    candles.push({ time: key / 1000, open, close, high: Math.max(open, ...prices), low: Math.min(open, ...prices) });
    prevClose = close;
  }
  return candles;
}

/** Deterministic-looking random walk ending at the live price; used only when CoinGecko is unavailable. */
function simulateCandles(lastPrice: number, interval: ChartInterval): Candle[] {
  const stepMs = { '1H': 5 * 60_000, '24H': 30 * 60_000, '1W': 4 * 3_600_000, '1M': 4 * 3_600_000 }[interval];
  const count = { '1H': 12, '24H': 48, '1W': 42, '1M': 180 }[interval];
  const vol = { '1H': 0.002, '24H': 0.006, '1W': 0.012, '1M': 0.015 }[interval];
  const end = Math.floor(Date.now() / stepMs) * stepMs;
  const closes: number[] = [lastPrice];
  for (let i = 1; i < count; i++) closes.unshift(closes[0] / (1 + (Math.random() - 0.5) * 2 * vol));
  return closes.map((close, i) => {
    const open = i === 0 ? close * (1 - vol / 2) : closes[i - 1];
    const wick = Math.abs(close - open) + close * vol * Math.random();
    return { time: (end - (count - 1 - i) * stepMs) / 1000, open, close, high: Math.max(open, close) + wick / 2, low: Math.min(open, close) - wick / 2 };
  });
}

export async function getCandles(coinIdOrSymbol: string, interval: ChartInterval) {
  const coin = findCoin(coinIdOrSymbol);
  if (!coin) throw new AppError(404, `Unknown coin "${coinIdOrSymbol}"`);
  if (!CHART_INTERVALS.includes(interval)) throw new AppError(400, `Interval must be one of ${CHART_INTERVALS.join(', ')}`);

  const key = `${coin.id}:${interval}`;
  const spec = SPECS[interval];
  let entry = cache.get(key);

  if (!entry || entry.expires < Date.now()) {
    try {
      let candles: Candle[];
      if (spec.mode === 'ohlc') {
        const rows = await coingecko.getOhlc(coin.id, spec.days);
        candles = rows.map(([ts, open, high, low, close]) => ({ time: ts / 1000, open, high, low, close }));
      } else {
        const { prices } = await coingecko.getMarketChart(coin.id, spec.days);
        const since = Date.now() - spec.windowMs!;
        candles = buildCandlesFromTicks(prices.filter(([ts]) => ts >= since - spec.bucketMs!), spec.bucketMs!);
      }
      entry = { expires: Date.now() + spec.ttlMs, candles, source: 'coingecko' };
      cache.set(key, entry);
    } catch (err) {
      console.warn(`[chart] ${key} fetch failed: ${(err as Error).message}`);
      if (!entry) {
        const live = priceAggregator.getQuote(coin.id)?.priceUsd ?? 100;
        entry = { expires: Date.now() + 30_000, candles: simulateCandles(live, interval), source: 'simulated' };
        cache.set(key, entry);
      }
    }
  }

  const candles = entry.candles;
  const first = candles[0];
  const last = candles[candles.length - 1];
  const dp = priceDecimals(last?.close ?? 1);
  return {
    coinId: coin.id,
    symbol: coin.symbol,
    interval,
    source: entry.source,
    /** Decimal places for axis labels (sub-dollar coins need more precision). */
    precision: dp,
    candles: candles.map((c) => ({ time: Math.floor(c.time), open: round(c.open, dp), high: round(c.high, dp), low: round(c.low, dp), close: round(c.close, dp) })),
    stats: first && last
      ? {
          open: round(first.open, dp),
          close: round(last.close, dp),
          high: round(Math.max(...candles.map((c) => c.high)), dp),
          low: round(Math.min(...candles.map((c) => c.low)), dp),
          changePct: round(pctChange(first.open, last.close)),
        }
      : null,
  };
}
