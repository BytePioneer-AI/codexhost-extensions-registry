-- CodexHost zero-ID anonymous product telemetry & extension marketplace stats schema (Cloudflare D1 / SQLite)
--
-- Privacy invariant:
-- This database contains ONLY aggregate counters and public extension download counts.
-- It intentionally has NO per-device table, NO install_id / user_id column, and NO IP storage.
-- Daily/weekly/monthly/retention deduplication happens strictly on the client before sending.

CREATE TABLE IF NOT EXISTS extension_downloads (
  id TEXT PRIMARY KEY,
  downloads INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_downloads_daily (
  day TEXT NOT NULL,
  id TEXT NOT NULL,
  downloads INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, id)
);

CREATE INDEX IF NOT EXISTS idx_ext_downloads_daily_day
  ON extension_downloads_daily(day);

CREATE TABLE IF NOT EXISTS daily_metrics (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  dim TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric, dim)
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_metric_day
  ON daily_metrics(metric, day);

CREATE TABLE IF NOT EXISTS period_metrics (
  period_type TEXT NOT NULL,
  period_key TEXT NOT NULL,
  metric TEXT NOT NULL,
  dim TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period_type, period_key, metric, dim)
);

CREATE TABLE IF NOT EXISTS worker_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_likes (
  slug TEXT PRIMARY KEY,
  likes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_likes (
  id TEXT PRIMARY KEY,
  likes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sponsor_clicks (
  slug TEXT PRIMARY KEY,
  clicks INTEGER NOT NULL DEFAULT 0,
  unique_clicks INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sponsor_clicks_daily (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  unique_clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, slug)
);

CREATE INDEX IF NOT EXISTS idx_sponsor_clicks_daily_day
  ON sponsor_clicks_daily(day);

CREATE TABLE IF NOT EXISTS sponsor_clicks_dims_daily (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  dim_type TEXT NOT NULL,
  dim_value TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, slug, dim_type, dim_value)
);

CREATE INDEX IF NOT EXISTS idx_sponsor_clicks_dims_daily_day
  ON sponsor_clicks_dims_daily(day);

-- Ephemeral daily salted one-way hashes (no raw IP or persistent user ID); old days are pruned automatically.
CREATE TABLE IF NOT EXISTS sponsor_click_dedup (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (day, slug, visitor_hash)
);

CREATE INDEX IF NOT EXISTS idx_sponsor_click_dedup_day
  ON sponsor_click_dedup(day);

-- Zero-ID aggregate release download counters (website 302 gateway + in-app updater pings).
-- Stores ONLY UTC day + allowlisted coarse dimensions (version, asset, platform, source, channel, CF country).
CREATE TABLE IF NOT EXISTS release_downloads_daily (
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  asset TEXT NOT NULL,
  platform TEXT NOT NULL,
  source TEXT NOT NULL,
  channel TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  downloads INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, version, asset, platform, source, channel, country)
);

CREATE INDEX IF NOT EXISTS idx_release_downloads_daily_day
  ON release_downloads_daily(day);
