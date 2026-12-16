-- STC Pay sales recorded by sellers (paid straight to the family's STC account) and per-booth switch.
-- Apply once: npx wrangler d1 execute little-merchant --remote --file=migrations/0003_stc_pay.sql
ALTER TABLE payments ADD COLUMN method TEXT NOT NULL DEFAULT 'gateway';   -- gateway | stc
ALTER TABLE reservations ADD COLUMN stc_allowed INTEGER NOT NULL DEFAULT 1;
