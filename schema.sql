-- Little Merchant — Cloudflare D1 schema
-- Apply with: npx wrangler d1 execute little-merchant --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS reservations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  zone          INTEGER NOT NULL,
  booth         INTEGER NOT NULL,
  name          TEXT    NOT NULL,
  item          TEXT    NOT NULL,
  description   TEXT    NOT NULL DEFAULT '',
  username      TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  pass_hash     TEXT    NOT NULL,
  pass_salt     TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  created_at    INTEGER NOT NULL
);
-- One live reservation per booth (rejected ones free the booth again)
CREATE UNIQUE INDEX IF NOT EXISTS one_live_booking
  ON reservations(zone, booth) WHERE status IN ('pending','approved');

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,           -- student | admin
  reservation_id INTEGER,
  expires_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id             TEXT PRIMARY KEY,        -- random, unguessable
  reservation_id INTEGER NOT NULL,
  amount_halalas INTEGER NOT NULL,        -- 1 SAR = 100 halalas, never floats
  currency       TEXT NOT NULL DEFAULT 'SAR',
  status         TEXT NOT NULL,           -- created | paid | failed | expired
  provider_ref   TEXT,
  checkout_url   TEXT,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  paid_at        INTEGER
);
CREATE INDEX IF NOT EXISTS payments_by_booth ON payments(reservation_id, created_at);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id    TEXT PRIMARY KEY,           -- makes webhook handling idempotent
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
