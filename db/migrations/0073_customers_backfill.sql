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

-- Backfill from the orders history (idempotent by phone PK upsert).
INSERT INTO customers (phone, name, email, first_order_at, last_order_at, orders_count, total_spent_paisa, marketing_consent, notes, created_at, updated_at)
SELECT o.phone,
       MAX(o.name),
       MAX(COALESCE(o.email, '')),
       MIN(o.created_at),
       MAX(o.created_at),
       COUNT(*),
       COALESCE(SUM(o.total_paisa), 0),
       COALESCE((SELECT c.granted FROM customer_marketing_consent c WHERE c.phone = o.phone LIMIT 1), 0),
       '',
       MIN(o.created_at),
       MAX(o.created_at)
FROM orders o
GROUP BY o.phone
ON CONFLICT(phone) DO UPDATE SET
  orders_count = excluded.orders_count,
  total_spent_paisa = excluded.total_spent_paisa,
  last_order_at = excluded.last_order_at,
  updated_at = excluded.updated_at;
