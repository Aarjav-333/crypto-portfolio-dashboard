import 'dotenv/config';

/** Central runtime configuration. Every tunable lives here, read once from the environment. */
export const config = {
  port: Number(process.env.PORT ?? 4000),
  /** e.g. postgres://crypto:crypto@localhost:5432/crypto_dashboard. Empty → in-memory pg-mem fallback. */
  databaseUrl: process.env.DATABASE_URL ?? '',
  coingecko: {
    baseUrl: process.env.COINGECKO_BASE_URL ?? 'https://api.coingecko.com/api/v3',
    /** Optional CoinGecko demo key; raises the free-tier rate limit. */
    apiKey: process.env.COINGECKO_API_KEY ?? '',
    timeoutMs: 10_000,
  },
  /** Price Aggregation Service poll interval: the spec asks for 60 seconds. */
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS ?? 60_000),
  demoUserId: 1,
  rebalance: {
    /** Drift (in percentage points) tolerated before an asset is flagged BUY/SELL. */
    defaultToleranceBandPct: 1,
    /** Simulated exchange fee applied to every trade, in percent of notional. */
    defaultFeePct: 0.1,
  },
  assistant: {
    /** The LLM path is used only when credentials are configured; otherwise the rule engine answers. */
    llmEnabled: Boolean(process.env.ANTHROPIC_API_KEY),
    model: process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5',
  },
} as const;

export interface TrackedCoin {
  id: string; // CoinGecko id
  symbol: string;
  name: string;
}

/** Top assets shown in the ticker ribbon and available for the portfolio, charts and alerts. */
export const TRACKED_COINS: TrackedCoin[] = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
  { id: 'solana', symbol: 'SOL', name: 'Solana' },
  { id: 'binancecoin', symbol: 'BNB', name: 'BNB' },
  { id: 'ripple', symbol: 'XRP', name: 'XRP' },
  { id: 'cardano', symbol: 'ADA', name: 'Cardano' },
  { id: 'dogecoin', symbol: 'DOGE', name: 'Dogecoin' },
  { id: 'polkadot', symbol: 'DOT', name: 'Polkadot' },
  { id: 'avalanche-2', symbol: 'AVAX', name: 'Avalanche' },
  { id: 'chainlink', symbol: 'LINK', name: 'Chainlink' },
];

export const findCoin = (idOrSymbol: string): TrackedCoin | undefined => {
  const needle = idOrSymbol.trim().toLowerCase();
  return TRACKED_COINS.find(
    (c) => c.id === needle || c.symbol.toLowerCase() === needle || c.name.toLowerCase() === needle,
  );
};
