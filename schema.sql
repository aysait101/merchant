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
  status        TEXT    NOT NULL DEFAULT 'pending',  -- unpaid | pending | approved | rejected
  created_at    INTEGER NOT NULL,
  stc_allowed   INTEGER NOT NULL DEFAULT 1,          -- organisers can switch STC Pay off per booth
  hold_expires  INTEGER                               -- unpaid bookings hold the booth until then
);
-- One live reservation per booth (rejected ones free the booth again)
CREATE UNIQUE INDEX IF NOT EXISTS one_live_booking
  ON reservations(zone, booth) WHERE status IN ('unpaid','pending','approved');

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
  paid_at        INTEGER,
  card_scheme    TEXT,                    -- mada | visa | mastercard | amex | gcc
  fee_halalas    INTEGER,                 -- HALA fee, fixed when paid
  method         TEXT NOT NULL DEFAULT 'gateway'  -- gateway | stc (logged by the seller, paid directly)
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

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  reservation_id INTEGER PRIMARY KEY,
  holder_name    TEXT NOT NULL,
  iban_enc       TEXT NOT NULL,     -- AES-GCM encrypted with the IBAN_KEY secret
  iban_last4     TEXT NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payouts (
  id             TEXT PRIMARY KEY,
  reservation_id INTEGER NOT NULL,
  amount_halalas INTEGER NOT NULL,
  holder_name    TEXT NOT NULL,     -- bank details copied at request time
  iban_enc       TEXT NOT NULL,
  iban_last4     TEXT NOT NULL,
  status         TEXT NOT NULL,     -- requested | sent | rejected
  requested_at   INTEGER NOT NULL,
  processed_at   INTEGER,
  reference      TEXT,              -- bank / HALA transfer reference
  note           TEXT               -- reason when rejected
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_payout ON payouts(reservation_id) WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS payouts_by_booth ON payouts(reservation_id, requested_at);

CREATE TABLE IF NOT EXISTS booth_fees (
  id             TEXT PRIMARY KEY,
  reservation_id INTEGER NOT NULL,
  amount_halalas INTEGER NOT NULL,
  method         TEXT NOT NULL,        -- online | cash | waived
  status         TEXT NOT NULL,        -- created | paid | cancelled
  provider_ref   TEXT,
  checkout_url   TEXT,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  paid_at        INTEGER,
  note           TEXT                  -- cash receipt number, or why it was waived
);
CREATE INDEX IF NOT EXISTS fees_by_booking ON booth_fees(reservation_id);
