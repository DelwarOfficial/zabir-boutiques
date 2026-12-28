-- Customer 360 foundation (C1): one row per customer phone, backfilled from
-- the orders history. Upserted on every new order going forward.
CREATE TABLE IF NOT EXISTS customers (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  first_order_at TEXT NOT NULL,
  last_order_at TEXT NOT NULL,
  orders_count INTEGER NOT NULL DEFAULT 0,
  total_spent_paisa INTEGER NOT NULL DEFAULT 0,
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_last_order ON customers(last_order_at DESC);

