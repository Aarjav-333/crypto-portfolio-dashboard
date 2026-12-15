# Project Progress Tracker — Crypto Portfolio Dashboard

> Quantiphi Vibe Coding Round · Dec 15, 2026 · 09:00 PM – 10:30 PM (hard deadline for final commit)

## 1. Problem Statement Analysis

**Mission:** a cryptocurrency portfolio tracker to monitor real-time market moves, visualise personal
holdings and track performance against historical benchmarks.

### Functional requirements

| # | Requirement | Area | Notes / interpretation |
|---|-------------|------|------------------------|
| F1 | **Market Watchlist**: scrolling ticker ribbon of top assets with live prices and green/red up/down indicators | Frontend | Infinite CSS marquee; data comes from the backend cache, never directly from CoinGecko |
| F2 | **Interactive Charting**: candlestick chart, per coin, intervals **1H / 24H / 1W / 1M** | Frontend + Backend | Backend builds OHLC candles (CoinGecko `/ohlc` + `/market_chart` for 1H) |
| F3 | **Portfolio Cards**: responsive grid; asset name, holdings, USD value, % gain/loss badge | Frontend | All numbers computed server-side |
| B1 | **Price Aggregation Service**: polls CoinGecko **every 60 s** | Backend | Background poller, in-memory cache, snapshots persisted to Postgres, resilient to rate limits |
| B2 | **Portfolio Valuation Engine**: net worth = quantities in **PostgreSQL** × live price feed | Backend | Per-asset value, cost basis, P&L, allocation % and totals |
| V1 | **Vibe Check: Portfolio Rebalance Simulator**: user sets Target Allocation %; backend computes actual vs target diff, flags **Buy/Sell (highlight in yellow)**, simulates trade outcome | Full stack | Validation (sum = 100 %), tolerance band, fees, before/after allocation |
| X1 | **Extra feature #1 (chatbot)**: AI Portfolio Assistant | Full stack | Q&A grounded in live portfolio/market data (server-side intent engine; optional LLM) |
| X2 | **Extra feature #2 (chatbot)**: Natural-language Smart Price Alerts | Full stack | "Alert me if BTC drops below 60000" → stored in Postgres, evaluated on every 60 s poll, notification feed |

### Non-functional constraints (from Candidate Guidelines)

- **All business logic, calculations and validations on the server**; frontend handles only presentation and interaction.
- Clean, scalable, well-structured architecture for both frontend and backend.
- Meaningful, **incremental Git commits** showing each piece of functionality.
- **Public GitHub repo**; nothing may be committed after **10:30 PM, Dec 15**.
- Be ready to explain the implementation in the Viva round.

## 2. Tech Stack & Architecture

- **Backend:** Node.js + Express + TypeScript (`tsx` runtime), `pg` for PostgreSQL, `zod` for validation.
- **Database:** PostgreSQL (`docker-compose.yml` provided). If no database is reachable, the server falls back to
  `pg-mem` (an in-memory Postgres engine running the same SQL) so the demo always runs.
- **Frontend:** React + Vite + TypeScript, `lightweight-charts` for candlesticks.
- **Data source:** CoinGecko public API v3 (optional demo key via `COINGECKO_API_KEY`).

```
server/src
  config/         env + constants (tracked coins, poll interval)
  db/             pool, schema.sql, migrations + seed
  repositories/   SQL data access (holdings, targets, alerts, snapshots)
  services/       coingecko client, price aggregator, valuation, chart, rebalance, alerts, assistant
  routes/         thin HTTP controllers (validation → service → JSON)
  utils/          math helpers, errors
client/src
  api/            typed API client
  components/     Ticker, CandleChart, PortfolioGrid, RebalanceSimulator, ChatAssistant, AlertsPanel
  hooks/          polling hook
```

## 3. Progress Log

| Time | Milestone | Status |
|------|-----------|--------|
| 21:07 | Problem analysed, plan + tracker created, public repo created and pushed | ✅ |
| 21:12 | Backend scaffold: Express + TS, PostgreSQL schema/seed, pg-mem fallback, docker-compose | ✅ |
| 21:13 | Price Aggregation Service (60 s CoinGecko poller, snapshots → Postgres) + OHLC chart service | ✅ |
| 21:14 | Portfolio Valuation Engine + trade recording (weighted avg cost) | ✅ |
| 21:14 | Rebalance Simulator backend (validation, drift, tolerance band, fees, post-trade state) | ✅ |
| 21:15 | Chat assistant + NL price alerts / trades (rule engine, optional Claude) | ✅ |
| 21:15 | Verified against real PostgreSQL (Docker) + live CoinGecko data | ✅ |
| 21:19 | Frontend: ticker ribbon, candlestick chart (1H/24H/1W/1M), portfolio cards | ✅ |
| 21:19 | Frontend: rebalance simulator modal (yellow BUY/SELL rows), chat assistant, alerts panel + toast | ✅ |
| 21:21 | Browser-tested end to end; fixed chart wheel capture and layout overflow | ✅ |
| 21:23 | Historical benchmark (portfolio vs BTC/ETH, alpha, drawdown) + vitest unit tests (8 passing) | ✅ |
| 21:25 | README (architecture, algorithms, API, setup) + tracker update | ✅ |
| 21:27 | Hardening: CoinGecko 429 cool-down with request priority, 6 h history cache, warm-up retries | ✅ |
| 21:31 | Final browser verification (benchmark, alerts toast, rebalance) + README screenshots | ✅ |
| 21:48 | Code review of `server/src`: fixed all 12 findings (chat parsing, transactions/row locks, alert status guard, simulated-price safety, CORS, env validation, pool errors); verified on PostgreSQL and pg-mem | ✅ |
| 21:53 | Code review of `client/src`: fixed all 7 findings (stale-response races, stale results after errors, chart zoom reset on poll, preset/benchmark refresh after save/trade) | ✅ |
| 22:01 | Second `server/src` review: fixed all 10 findings (dollar-amount/'for'/decimal parsing, per-quote simulated flag, no stale snapshots, 400/413 for bad bodies, pg-mem serialised transactions, warm-up crash, unpriced holdings) | ✅ |
| 22:09 | Second `client/src` review: fixed all 4 findings (blank inputs no longer sent as 0, Save retryable after an error, toast timers/multiple alerts, unpriced holdings shown as '–' with a net-worth note) | ✅ |
| 22:11 | Added SVG favicon (pulse line, matches dark theme) + theme-color | ✅ |

### Requirement checklist

- [x] F1 Market Watchlist ticker ribbon with green/red indicators
- [x] F2 Candlestick chart with 1H / 24H / 1W / 1M toggles per coin
- [x] F3 Responsive portfolio cards (name, holdings, USD value, gain/loss badge)
- [x] B1 Price Aggregation Service polling CoinGecko every 60 s
- [x] B2 Portfolio Valuation Engine (PostgreSQL quantities × live prices)
- [x] V1 Rebalance Simulator: targets, server-side diff, BUY/SELL highlighted yellow, simulated outcome
- [x] Mission: performance vs historical benchmarks
- [x] X1 AI Portfolio Assistant (chatbot insights grounded in live data)
- [x] X2 Conversational actions: NL price alerts (evaluated every poll) + NL trade logging
- [x] All business logic/validation server-side; frontend presentation only
- [x] Incremental commits pushed to a public GitHub repo

## 4. Decisions & Trade-offs

- CoinGecko's free tier is rate-limited, so the backend is the **only** caller: one `/coins/markets` request
  every 60 s for all tracked coins, plus cached chart requests. The frontend never calls CoinGecko.
- If CoinGecko fails (429/network), the last good prices are served and the response is flagged `stale`.
- Single demo user (`user_id = 1`) seeded with holdings; the schema is multi-user ready.
- CoinGecko's keyless public tier allows only a few calls per minute. After a 429 the backend enters a cool-down in
  which only the 60 s price poll may call out; charts and history serve cache. A free demo key (`COINGECKO_API_KEY`)
  removes most of the pressure.
- State-changing chat commands (alerts, trades) always go through the deterministic parser, never an LLM, so the
  actions are predictable; the optional Claude layer only rewords answers to questions.
