import { config, TRACKED_COINS } from '../config/env.js';
import { snapshotsRepo } from '../repositories/snapshots.repo.js';
import { round } from '../utils/math.js';
import { coingecko } from './coingecko.client.js';

export type PriceSource = 'coingecko' | 'simulated';

export interface MarketQuote {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number;
  change1hPct: number | null;
  change24hPct: number;
  change7dPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  high24h: number | null;
  low24h: number | null;
  /** Direction of the 24h move: drives the green/red ticker indicator. */
  direction: 'up' | 'down' | 'flat';
  /** Direction versus the previous poll (tick-to-tick flash). */
  tickDirection: 'up' | 'down' | 'flat';
  /** True for fallback random-walk prices: never used for alerts, trades or benchmarks. */
  simulated: boolean;
}

export interface AggregatorStatus {
  source: PriceSource;
  lastUpdated: string | null;
  lastAttempt: string | null;
  lastError: string | null;
  stale: boolean;
  pollIntervalMs: number;
  nextPollAt: string | null;
}

type Listener = (quotes: Map<string, MarketQuote>) => Promise<void> | void;

/** Reference prices used only when CoinGecko is unreachable at boot, so the dashboard is never empty. */
const FALLBACK_PRICES: Record<string, number> = {
  bitcoin: 98000, ethereum: 3600, solana: 190, binancecoin: 680, ripple: 2.3,
  cardano: 0.85, dogecoin: 0.32, polkadot: 7.2, 'avalanche-2': 38, chainlink: 21,
};

const directionOf = (v: number): 'up' | 'down' | 'flat' => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

/**
 * Price Aggregation Service.
 * Polls CoinGecko every `pollIntervalMs` (60 s) with ONE batched request for all tracked coins,
 * keeps the latest quotes in memory for fast reads, persists a snapshot of each poll to PostgreSQL,
 * and notifies listeners (e.g. the alert engine). On failure it keeps serving the last good prices.
 */
class PriceAggregator {
  private quotes = new Map<string, MarketQuote>();
  private listeners: Listener[] = [];
  private timer: NodeJS.Timeout | null = null;
  private status: AggregatorStatus = {
    source: 'coingecko',
    lastUpdated: null,
    lastAttempt: null,
    lastError: null,
    stale: true,
    pollIntervalMs: config.pollIntervalMs,
    nextPollAt: null,
  };

  async start(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), config.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  onUpdate(listener: Listener): void {
    this.listeners.push(listener);
  }

  getQuotes(): MarketQuote[] {
    return TRACKED_COINS.map((c) => this.quotes.get(c.id)).filter((q): q is MarketQuote => Boolean(q));
  }

  getQuote(coinId: string): MarketQuote | undefined {
    return this.quotes.get(coinId);
  }

  getPriceMap(): Map<string, MarketQuote> {
    return this.quotes;
  }

  getStatus(): AggregatorStatus {
    return { ...this.status };
  }

  async refresh(): Promise<void> {
    const now = new Date();
    this.status.lastAttempt = now.toISOString();
    let fresh = false;
    this.status.nextPollAt = new Date(now.getTime() + config.pollIntervalMs).toISOString();
    try {
      const markets = await coingecko.getMarkets(TRACKED_COINS.map((c) => c.id));
      for (const m of markets) {
        const prev = this.quotes.get(m.id);
        const change24 = m.price_change_percentage_24h ?? 0;
        this.quotes.set(m.id, {
          id: m.id,
          symbol: m.symbol.toUpperCase(),
          name: m.name,
          image: m.image,
          priceUsd: m.current_price,
          change1hPct: m.price_change_percentage_1h_in_currency ?? null,
          change24hPct: round(change24, 2),
          change7dPct: m.price_change_percentage_7d_in_currency ?? null,
          marketCapUsd: m.market_cap,
          volume24hUsd: m.total_volume,
          high24h: m.high_24h,
          low24h: m.low_24h,
          direction: directionOf(change24),
          tickDirection: prev ? directionOf(m.current_price - prev.priceUsd) : 'flat',
          simulated: false,
        });
      }
      // A partial response must not leave earlier simulated quotes looking like real data.
      const returned = new Set(markets.map((m) => m.id));
      for (const [id, q] of this.quotes) if (q.simulated && !returned.has(id)) this.quotes.delete(id);
      Object.assign(this.status, { source: 'coingecko', lastUpdated: now.toISOString(), lastError: null, stale: false });
      fresh = true;
    } catch (err) {
      this.status.lastError = (err as Error).message;
      this.status.stale = true;
      console.warn(`[aggregator] poll failed: ${this.status.lastError}`);
      // Never leave the dashboard empty: simulate a gentle random walk until CoinGecko recovers.
      // At boot, prefer the last real prices saved in PostgreSQL (shown as stale) over a simulation.
      if (this.quotes.size === 0) await this.restoreFromSnapshots();
      if (this.quotes.size === 0 || this.status.source === 'simulated') {
        this.simulateTick(now);
        fresh = true;
      }
    }

    // Persist only prices produced by this poll; re-saving stale quotes would fake a flat history.
    try {
      if (fresh) {
        await snapshotsRepo.insertMany(
          this.getQuotes().map((q) => ({ assetId: q.id, priceUsd: q.priceUsd, change24hPct: q.change24hPct, source: q.simulated ? 'simulated' : 'coingecko' })),
        );
      }
    } catch (err) {
      console.warn(`[aggregator] snapshot persist failed: ${(err as Error).message}`);
    }

    for (const listener of this.listeners) {
      try {
        await listener(this.quotes);
      } catch (err) {
        console.warn(`[aggregator] listener failed: ${(err as Error).message}`);
      }
    }
  }

  private async restoreFromSnapshots(): Promise<void> {
    try {
      const last = await snapshotsRepo.latestReal();
      for (const s of last) {
        const coin = TRACKED_COINS.find((c) => c.id === s.assetId);
        if (!coin) continue;
        this.quotes.set(coin.id, {
          id: coin.id, symbol: coin.symbol, name: coin.name, image: null,
          priceUsd: s.priceUsd, change1hPct: null, change24hPct: round(s.change24hPct, 2), change7dPct: null,
          marketCapUsd: null, volume24hUsd: null, high24h: null, low24h: null,
          direction: directionOf(s.change24hPct), tickDirection: 'flat', simulated: false,
        });
      }
      if (last.length) {
        const newest = last.map((s) => s.capturedAt).sort().at(-1)!;
        Object.assign(this.status, { source: 'coingecko', lastUpdated: newest, stale: true });
        console.log(`[aggregator] restored ${last.length} last-known real prices from PostgreSQL (stale)`);
      }
    } catch (err) {
      console.warn(`[aggregator] snapshot restore failed: ${(err as Error).message}`);
    }
  }

  private simulateTick(now: Date): void {
    for (const coin of TRACKED_COINS) {
      const prev = this.quotes.get(coin.id);
      const base = prev?.priceUsd ?? FALLBACK_PRICES[coin.id] ?? 1;
      const price = base * (1 + (Math.random() - 0.5) * 0.006);
      const change24 = prev ? prev.change24hPct + (Math.random() - 0.5) * 0.4 : (Math.random() - 0.45) * 6;
      this.quotes.set(coin.id, {
        id: coin.id, symbol: coin.symbol, name: coin.name, image: null,
        priceUsd: price, change1hPct: null, change24hPct: round(change24, 2), change7dPct: null,
        marketCapUsd: null, volume24hUsd: null, high24h: null, low24h: null,
        direction: directionOf(change24), tickDirection: prev ? directionOf(price - prev.priceUsd) : 'flat',
        simulated: true,
      });
    }
    Object.assign(this.status, { source: 'simulated', lastUpdated: now.toISOString() });
  }
}

export const priceAggregator = new PriceAggregator();
