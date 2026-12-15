import { config } from '../config/env.js';

export class UpstreamError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
  }
}

export interface CgMarket {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  total_volume: number;
  high_24h: number;
  low_24h: number;
  price_change_percentage_24h: number | null;
  price_change_percentage_1h_in_currency?: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  last_updated: string;
}

/**
 * Shared rate-limit guard. After a 429 every low-priority call (charts, history) is skipped until
 * the cool-down ends, so the 60 s price poll (high priority) keeps the free-tier quota.
 */
let cooldownUntil = 0;
export const coingeckoCooldown = () => Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));

async function cgFetch<T>(path: string, params: Record<string, string>, priority: 'high' | 'low' = 'low'): Promise<T> {
  if (priority === 'low' && Date.now() < cooldownUntil) {
    throw new UpstreamError(`CoinGecko rate-limit cool-down (${coingeckoCooldown()}s left)`, 429);
  }
  const url = new URL(config.coingecko.baseUrl + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const headers: Record<string, string> = { accept: 'application/json' };
  if (config.coingecko.apiKey) headers['x-cg-demo-api-key'] = config.coingecko.apiKey;

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(config.coingecko.timeoutMs) });
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after'));
    cooldownUntil = Date.now() + (retryAfter > 0 ? retryAfter * 1000 : 60_000);
  }
  if (!res.ok) throw new UpstreamError(`CoinGecko responded ${res.status} for ${path}`, res.status);
  return (await res.json()) as T;
}

/** Minimal typed client for the CoinGecko v3 endpoints we use. Only the backend talks to CoinGecko. */
export const coingecko = {
  getMarkets: (ids: string[]) =>
    cgFetch<CgMarket[]>('/coins/markets', {
      vs_currency: 'usd',
      ids: ids.join(','),
      price_change_percentage: '1h,24h,7d',
      sparkline: 'false',
    }, 'high'),

  /** OHLC candles: days=1 → 30-min candles, days=7/30 → 4-hour candles. Rows: [ts, o, h, l, c]. */
  getOhlc: (coinId: string, days: number) =>
    cgFetch<Array<[number, number, number, number, number]>>(`/coins/${coinId}/ohlc`, { vs_currency: 'usd', days: String(days) }),

  /** Price ticks: days=1 → ~5-minute granularity. */
  getMarketChart: (coinId: string, days: number, interval?: 'daily') =>
    cgFetch<{ prices: Array<[number, number]> }>(`/coins/${coinId}/market_chart`, {
      vs_currency: 'usd',
      days: String(days),
      ...(interval ? { interval } : {}),
    }),
};
