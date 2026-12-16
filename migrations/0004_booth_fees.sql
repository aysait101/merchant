-- Booth fees: paid online to confirm a booking, or recorded by organisers for cash.
-- Apply once: npx wrangler d1 execute little-merchant --remote --file=migrations/0004_booth_fees.sql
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

-- Unpaid bookings hold their booth until hold_expires.
ALTER TABLE reservations ADD COLUMN hold_expires INTEGER;
DROP INDEX IF EXISTS one_live_booking;
CREATE UNIQUE INDEX one_live_booking ON reservations(zone, booth) WHERE status IN ('unpaid','pending','approved');

-- Bookings made before booth fees existed are marked as waived.
INSERT INTO booth_fees (id, reservation_id, amount_halalas, method, status, created_at, expires_at, paid_at, note)
  SELECT lower(hex(randomblob(16))), id, 0, 'waived', 'paid', created_at, created_at, created_at, 'Booked before booth fees'
  FROM reservations WHERE status IN ('pending','approved');
