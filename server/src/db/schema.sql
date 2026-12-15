CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assets (
  id      TEXT PRIMARY KEY,          -- CoinGecko id, e.g. 'bitcoin'
  symbol  TEXT NOT NULL,
  name    TEXT NOT NULL
);

-- User-owned quantities: the source of truth for the Portfolio Valuation Engine.
CREATE TABLE IF NOT EXISTS holdings (
  user_id        INTEGER NOT NULL REFERENCES users(id),
  asset_id       TEXT NOT NULL REFERENCES assets(id),
  quantity       NUMERIC NOT NULL CHECK (quantity >= 0),
  avg_buy_price  NUMERIC NOT NULL CHECK (avg_buy_price >= 0),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, asset_id)
);

-- Saved "Target Allocation" percentages for the Rebalance Simulator.
CREATE TABLE IF NOT EXISTS target_allocations (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  asset_id    TEXT NOT NULL REFERENCES assets(id),
  target_pct  NUMERIC NOT NULL CHECK (target_pct >= 0 AND target_pct <= 100),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, asset_id)
);

-- Every poll of the Price Aggregation Service is persisted (audit trail / history).
CREATE TABLE IF NOT EXISTS price_snapshots (
  id              SERIAL PRIMARY KEY,
  asset_id        TEXT NOT NULL REFERENCES assets(id),
  price_usd       NUMERIC NOT NULL,
  change_24h_pct  NUMERIC,
  source          TEXT NOT NULL,
  captured_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_snapshots_asset_time ON price_snapshots (asset_id, captured_at);

-- Smart price alerts (created from the chat assistant or the alerts panel).
CREATE TABLE IF NOT EXISTS price_alerts (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id),
  asset_id         TEXT NOT NULL REFERENCES assets(id),
  direction        TEXT NOT NULL CHECK (direction IN ('above', 'below')),
  target_price     NUMERIC NOT NULL CHECK (target_price > 0),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'triggered', 'dismissed')),
  source_text      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  triggered_at     TIMESTAMPTZ,
  triggered_price  NUMERIC
);
