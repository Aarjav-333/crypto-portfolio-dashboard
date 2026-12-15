/** Typed API client. The frontend only presents data: every number below is computed by the server. */

export interface MarketQuote {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number;
  change24hPct: number;
  direction: 'up' | 'down' | 'flat';
  tickDirection: 'up' | 'down' | 'flat';
}

export interface PricingStatus {
  source: 'coingecko' | 'simulated';
  lastUpdated: string | null;
  lastError: string | null;
  stale: boolean;
  pollIntervalMs: number;
  nextPollAt: string | null;
}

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
  priced: boolean;
}

export interface Portfolio {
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
  pricing: PricingStatus;
}

export type ChartInterval = '1H' | '24H' | '1W' | '1M';

export interface CandleResponse {
  coinId: string;
  symbol: string;
  interval: ChartInterval;
  source: 'coingecko' | 'simulated';
  precision: number;
  candles: Array<{ time: number; open: number; high: number; low: number; close: number }>;
  stats: { open: number; close: number; high: number; low: number; changePct: number } | null;
}

export interface TargetPresets {
  assets: Array<{ assetId: string; symbol: string; name: string; currentPct: number; equalWeightPct: number; savedPct: number | null }>;
  hasSavedTargets: boolean;
  defaults: { toleranceBandPct: number; feePct: number };
}

export interface RebalanceRow {
  assetId: string;
  symbol: string;
  name: string;
  priceUsd: number;
  currentQty: number;
  currentValueUsd: number;
  actualPct: number;
  targetPct: number;
  driftPct: number;
  action: 'BUY' | 'SELL' | 'HOLD';
  needsAction: boolean;
  tradeQty: number;
  tradeValueUsd: number;
  feeUsd: number;
  postTradeQty: number;
  postTradeValueUsd: number;
  postTradePct: number;
}

export interface RebalanceResult {
  rows: RebalanceRow[];
  summary: {
    netWorthBeforeUsd: number;
    totalBuyUsd: number;
    totalSellUsd: number;
    totalFeesUsd: number;
    netCashFlowUsd: number;
    netWorthAfterUsd: number;
    turnoverPct: number;
    tradesRequired: number;
    maxDriftBeforePct: number;
    maxDriftAfterPct: number;
    toleranceBandPct: number;
    feePct: number;
  };
  saved: boolean;
}

export interface PriceAlert {
  id: number;
  assetId: string;
  symbol: string;
  direction: 'above' | 'below';
  targetPrice: number;
  status: 'active' | 'triggered' | 'dismissed';
  sourceText: string | null;
  createdAt: string;
  triggeredAt: string | null;
  triggeredPrice: number | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatResponse {
  reply: string;
  intent: string;
  engine: 'rules' | 'claude';
  action?: { type: 'alert_created' | 'trade_recorded'; data: unknown };
  suggestions: string[];
}

export interface Benchmark {
  days: number;
  points: Array<{ date: string; portfolio: number; btc: number; eth: number; portfolioValueUsd: number }>;
  returns: { portfolioPct: number; btcPct: number; ethPct: number };
  alphaVsBtcPct: number;
  alphaVsEthPct: number;
  maxDrawdownPct: { portfolio: number; btc: number; eth: number };
  methodology: string;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: { 'content-type': 'application/json' }, ...init });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(body.details) ? `: ${body.details.map((d: { message: string }) => d.message).join(', ')}` : '';
    throw new ApiError(`${body.error ?? res.statusText}${detail}`, res.status, body.details);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  tickers: () => request<{ quotes: MarketQuote[]; status: PricingStatus }>('/market/tickers'),
  candles: (coinId: string, interval: ChartInterval) => request<CandleResponse>(`/market/${coinId}/candles?interval=${interval}`),
  portfolio: () => request<Portfolio>('/portfolio'),
  benchmark: (days: number) => request<Benchmark>(`/portfolio/benchmark?days=${days}`),
  rebalanceTargets: () => request<TargetPresets>('/rebalance/targets'),
  simulateRebalance: (body: { targets: Array<{ assetId: string; targetPct: number }>; toleranceBandPct?: number; feePct?: number; save?: boolean }) =>
    post<RebalanceResult>('/rebalance/simulate', body),
  alerts: () => request<{ alerts: PriceAlert[] }>('/alerts'),
  createAlert: (body: { asset: string; direction: 'above' | 'below'; targetPrice: number }) => post<{ alert: PriceAlert }>('/alerts', body),
  dismissAlert: (id: number) => request<void>(`/alerts/${id}/dismiss`, { method: 'POST' }),
  deleteAlert: (id: number) => request<void>(`/alerts/${id}`, { method: 'DELETE' }),
  chat: (message: string, history: ChatMessage[]) => post<ChatResponse>('/chat', { message, history }),
};
