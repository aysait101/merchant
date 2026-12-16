-- Card fees per sale, organiser settings, sellers' bank details and transfer requests.
-- Apply once: npx wrangler d1 execute little-merchant --remote --file=migrations/0002_fees_and_payouts.sql

ALTER TABLE payments ADD COLUMN card_scheme TEXT;      -- mada | visa | mastercard | amex | gcc
ALTER TABLE payments ADD COLUMN fee_halalas INTEGER;   -- HALA fee for this sale, fixed when it was paid

-- Sales paid before this change were test sales: count them as mada.
UPDATE payments SET card_scheme = 'mada', fee_halalas = MIN(CAST(ROUND(amount_halalas * 0.008) AS INTEGER), 16000)
  WHERE status = 'paid' AND card_scheme IS NULL;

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
