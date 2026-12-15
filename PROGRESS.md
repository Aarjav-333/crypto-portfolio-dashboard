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
| 21:07 | Problem analysed, plan + tracker created | ✅ |
| | Repo initialised and pushed to GitHub | ⏳ |
| | Backend scaffold + PostgreSQL schema/seed | ⏳ |
| | Price Aggregation Service (60 s poller) | ⏳ |
| | Portfolio Valuation Engine + API | ⏳ |
| | Chart OHLC service (1H/24H/1W/1M) | ⏳ |
| | Rebalance Simulator (backend) | ⏳ |
| | Chat assistant + NL price alerts (backend) | ⏳ |
| | Frontend: ticker, chart, portfolio cards | ⏳ |
| | Frontend: rebalance simulator UI | ⏳ |
| | Frontend: chat assistant + alerts | ⏳ |
| | README, final polish, final push | ⏳ |

## 4. Decisions & Trade-offs

- CoinGecko's free tier is rate-limited, so the backend is the **only** caller: one `/coins/markets` request
  every 60 s for all tracked coins, plus cached chart requests. The frontend never calls CoinGecko.
- If CoinGecko fails (429/network), the last good prices are served and the response is flagged `stale`.
- Single demo user (`user_id = 1`) seeded with holdings; the schema is multi-user ready.
