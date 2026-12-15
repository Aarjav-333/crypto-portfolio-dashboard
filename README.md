# CryptoPulse: Crypto Portfolio Dashboard

A full-stack cryptocurrency portfolio tracker built for the **Quantiphi Vibe Coding round**. It monitors live market
moves, values your holdings from PostgreSQL against a real-time CoinGecko feed, compares your performance with
historical benchmarks, simulates portfolio rebalancing, and adds a chat assistant that can answer questions **and take
actions** (price alerts, trade logging).

![Dashboard: live ticker, candlestick chart, chat assistant](docs/dashboard.jpg)
![Performance vs. benchmarks and portfolio cards](docs/benchmark.jpg)

> **Design rule from the brief:** all business logic, calculations and validation run on the **server**. The React
> client only renders what the API returns and collects user input.

---

## Features → requirements

| Requirement (from the brief) | Implementation |
|---|---|
| **Market Watchlist**: scrolling ticker with live prices and green/red indicators | `TickerRibbon`: infinite CSS marquee of 10 top coins, ▲/▼ 24h change colouring, flash on tick-to-tick moves, pause on hover, click to open chart |
| **Interactive Charting**: candlesticks with 1H / 24H / 1W / 1M toggle | `CandleChart` (TradingView lightweight-charts) ← `GET /api/market/:coin/candles?interval=` built by `chart.service.ts` |
| **Portfolio Cards**: responsive grid with name, holdings, USD value, % gain/loss badge | `PortfolioGrid`: auto-fill CSS grid, P&L badge, 24h change, avg cost, allocation bar + summary strip (net worth, P&L, 24h) |
| **Price Aggregation Service**: polls CoinGecko every 60 s | `priceAggregator.service.ts`: one batched `/coins/markets` call per minute → in-memory cache, every poll persisted to `price_snapshots` |
| **Portfolio Valuation Engine**: net worth = PostgreSQL quantities × live prices | `portfolio.service.ts#getValuation`: per-position value, cost basis, P&L, 24h change, allocation; totals, best/worst performer |
| **Vibe Check: Portfolio Rebalance Simulator** | `rebalance.service.ts` + `RebalanceSimulator` modal: target %, server-side validation, drift, **BUY/SELL rows highlighted yellow**, simulated trade outcome, fees, save targets |
| *Mission:* "track trade performance against historical benchmarks" | `benchmark.service.ts` + `BenchmarkCard`: current holdings replayed over 7/30/90 days vs BTC & ETH; return, alpha, max drawdown |
| **Extra feature #1 (chatbot)** | **Ask-your-portfolio AI assistant**: see below |
| **Extra feature #2 (chatbot)** | **Conversational actions: natural-language price alerts + trade logging**: see below |

### The two extra chatbot features

1. **Ask-your-portfolio assistant (insights).** Ask "What's my net worth?", "Best performer?", "How is ETH doing?",
   "Show my allocation", "Should I rebalance?", "Market pulse today". Answers are **grounded in live server data**: the
   assistant calls the same valuation, rebalance and market services as the dashboard, so it can't make up numbers.
   It runs on a deterministic intent engine by default. If `ANTHROPIC_API_KEY` is set, question answers are written by
   Claude (`claude-opus-5-5`) with the live portfolio passed as JSON context; if that call fails, the rule engine
   answers instead.
2. **Conversational actions (the chatbot *does* things).**
   - *"Alert me if BTC drops below 40k"* → parsed server-side (coin, direction, `k`/`m` suffixes) → stored in the
     `price_alerts` table → checked by the **alert engine on every 60 s price poll** → the UI shows a toast and a
     highlighted alert. If the condition is already true it fires immediately.
   - *"Buy 0.5 SOL"* / *"Sold 2 ETH at 1500"* → records the trade, updates the weighted-average cost basis in
     PostgreSQL (overselling is rejected), and the portfolio cards refresh.
   - State-changing commands always run through the deterministic parser, never an LLM, so they are predictable and
     safe.

---

## Architecture

```
                ┌──────────────────────── server (Express + TypeScript) ────────────────────────┐
 CoinGecko ◄────┤ coingecko.client ◄── priceAggregator (setInterval 60s) ──► price_snapshots (PG) │
   API          │                        │ in-memory quote cache         └──► alert engine ──► price_alerts (PG)
                │                        ▼                                                    │
                │  chart.service (OHLC + TTL cache)   portfolio.service ◄── holdings (PG)       │
                │  benchmark.service (daily history)  rebalance.service ◄── target_allocations   │
                │  assistant.service (intents → services, optional Claude)                     │
                │  routes/* (thin controllers, zod validation) → errorMiddleware              │
                └───────────────────────────────▲──────────────────────────────────────────────┘
                                                │ REST /api/*  (Vite dev proxy)
                ┌───────────────────────────────┴─────── client (React + Vite) ───────────────┐
                │ TickerRibbon · CandleChart · PortfolioGrid · BenchmarkCard                   │
                │ RebalanceSimulator · ChatAssistant · AlertsPanel   (usePolling every 15 s)   │
                └──────────────────────────────────────────────────────────────────────────────┘
```

```
server/src
  config/env.ts            runtime config + tracked coins
  db/                      schema.sql, pool (PostgreSQL → pg-mem fallback), migrate + seed
  repositories/            SQL only: holdings, targets, snapshots, alerts
  services/                business logic: aggregator, valuation, chart, rebalance, benchmark, alerts, assistant
  routes/                  HTTP controllers (validate → call service → JSON)
  utils/                   AppError + async handler + error middleware, rounding helpers
server/tests               vitest unit tests (rebalance maths, NL parsing, drawdown)
client/src
  api/client.ts            typed API client + response types
  components/              UI components (presentation only)
  hooks/usePolling.ts      interval data fetching
  format.ts                display formatting only
```

### Database schema (PostgreSQL)

`users` · `assets` · `holdings (user_id, asset_id, quantity, avg_buy_price)` ·
`target_allocations (user_id, asset_id, target_pct)` · `price_snapshots (asset_id, price_usd, change_24h_pct, source, captured_at)` ·
`price_alerts (asset_id, direction, target_price, status, triggered_at, triggered_price, source_text)`.
CHECK constraints guard quantities, prices, percentages and enum-like columns. The demo user (id 1) is seeded with six
holdings.

---

## Key algorithms

**Portfolio valuation** (per position): `value = qty × livePrice`, `cost = qty × avgBuyPrice`,
`P&L% = (value − cost) / cost`, `24h $ change = value − value / (1 + change24h%)`, `allocation = value / Σ value`.

**Rebalance simulator**
1. Validate: every held asset has exactly one target, each 0–100 %, total = 100 % (±0.01), assets must be held.
2. `actual% = value / netWorth`, `drift = actual% − target%` (positive = overweight).
3. If `|drift| ≤ tolerance band` (default ±1 pp) → **HOLD**; else `Δ$ = netWorth × target% − value` → **BUY** (Δ>0) or
   **SELL** (Δ<0), `tradeQty = |Δ$| / price`. Rows with BUY/SELL get `needsAction: true` → highlighted yellow.
4. Simulate: post-trade quantities and allocation, fees (`|Δ$| × fee%`, default 0.1 %), total buys/sells,
   net cash flow (`sells − buys − fees`), turnover, max drift before → after, net worth after fees.
5. Optionally persist targets (`save: true`). The UI sends each edit (debounced 300 ms) and shows the server's result
   or validation error. The client never checks or calculates targets itself.

**Candles.** 24H → CoinGecko OHLC (30-min candles); 1W/1M → OHLC (4-hour candles); **1H** → the free API has no
sub-30-minute OHLC, so the server fetches ~5-minute ticks and aggregates the last hour into 5-minute candles
(`buildCandlesFromTicks`). Responses are cached for 1–10 min depending on interval.

**Benchmark.** Daily closes for each held coin plus BTC/ETH; `portfolioValue_d = Σ qty × close_d` using *current*
holdings; each series is indexed to 100 at the window start. The response reports return, alpha vs BTC/ETH and max
drawdown.

### Reliability around CoinGecko's free tier
- The backend is the **only** CoinGecko caller: one batched markets request per minute for all coins.
- If a poll fails, the last good prices keep being served, marked `stale`. A simulated random-walk feed (labelled
  in the UI) is used **only** if the server boots with no data at all.
- **429 cool-down with priority:** after a 429 (honouring `Retry-After`), low-priority calls (charts, history) are
  skipped until the cool-down ends, so the 60 s price poll keeps the quota. `/api/health` shows the remaining cool-down.
- Chart responses are cached (1–10 min). Daily history is cached for 6 h, since past closes never change, and today's
  point comes from the live feed. History is warmed in the background, one coin every 15 s, with retries, and the UI
  retries automatically while it loads.
- Without a key the public API allows only a few calls per minute. Setting `COINGECKO_API_KEY` (free demo key) raises
  the limit considerably.

---

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | DB mode, price-feed status, assistant engine |
| GET | `/api/market/tickers` | Latest quotes + aggregator status |
| GET | `/api/market/:coinId/candles?interval=1H\|24H\|1W\|1M` | OHLC candles + stats |
| GET | `/api/portfolio` | Valuation: positions + totals |
| GET | `/api/portfolio/benchmark?days=7\|30\|90` | Portfolio vs BTC/ETH indexed series |
| POST | `/api/portfolio/holdings/:assetId/trades` | `{ side, quantity, priceUsd? }` record a trade |
| GET | `/api/rebalance/targets` | Presets: current / equal-weight / saved |
| POST | `/api/rebalance/simulate` | `{ targets[], toleranceBandPct?, feePct?, save? }` |
| GET / POST | `/api/alerts` | List / create `{ asset, direction, targetPrice }` |
| POST / DELETE | `/api/alerts/:id/dismiss`, `/api/alerts/:id` | Dismiss / delete |
| POST | `/api/chat` | `{ message, history? }` → `{ reply, intent, engine, action?, suggestions }` |

Validation errors return `400 { error, details[] }`; unknown coins return `404`; upstream outages return `503`.

---

## Running locally

Prerequisites: **Node 20+**, **Docker** (for PostgreSQL; optional, see the fallback below).

```bash
# 1. PostgreSQL (host port 5442 by default; override with DB_PORT)
docker compose up -d db

# 2. Backend → http://localhost:4000
cd server
cp .env.example .env          # DATABASE_URL already points at the compose database
npm install
npm run dev                   # schema + seed are applied automatically on boot

# 3. Frontend → http://localhost:5180  (proxies /api to :4000)
cd ../client
npm install
npm run dev
```

**No Docker?** Leave `DATABASE_URL` empty (or let the connection fail): the server falls back to **pg-mem**, an
in-memory PostgreSQL engine that runs the same schema and SQL, so the app still runs (data resets on restart).

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | 4000 | API port |
| `DATABASE_URL` | – | PostgreSQL connection string |
| `COINGECKO_API_KEY` | – | Optional CoinGecko demo key (higher rate limits) |
| `POLL_INTERVAL_MS` | 60000 | Price Aggregation Service interval (minimum 10000; invalid values fall back to 60000) |
| `CORS_ORIGIN` | http://localhost:5180 | Browser origin(s) allowed to call the API |
| `ANTHROPIC_API_KEY` | – | Optional: Claude-written answers in the assistant |

Tests: `cd server && npm test` (vitest), typecheck: `npm run typecheck`.

---

## Trade-offs and next steps

- **Single demo user.** The schema is keyed by `user_id`; adding auth middleware to supply it is the next step.
  Until then, CORS is restricted to the dashboard's origin.
- **Data integrity.** Trades are a read-modify-write inside a transaction with a `SELECT … FOR UPDATE` row lock
  (5 concurrent buys were tested and none were lost); saving targets is atomic; alerts only move `active → triggered`;
  simulated fallback prices never fire alerts or set trade prices.
- **Polling, not push.** The client polls the server cache every 15 s (the server polls CoinGecko every 60 s).
  Server-Sent Events from the aggregator would be the natural upgrade.
- **Number precision.** PostgreSQL stores `NUMERIC`; JavaScript maths uses doubles with explicit rounding on output.
  A production ledger would use a decimal library end-to-end.
- **Benchmark methodology** replays *current* holdings (it answers "how has this basket done?"); a full trade ledger
  would allow time-weighted returns.
