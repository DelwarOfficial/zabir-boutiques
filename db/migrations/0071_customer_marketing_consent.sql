-- Marketing consent capture at the order-success moment (L3). The existing
-- customer_consent table is session-scoped with no contact identity; orders
-- collect a phone, so store the marketing opt-in keyed by that phone.
CREATE TABLE IF NOT EXISTS customer_marketing_consent (
  phone TEXT PRIMARY KEY,
  order_number TEXT NOT NULL,
  granted INTEGER NOT NULL DEFAULT 1 CHECK (granted IN (0,1)),
  created_at TEXT NOT NULL
);
