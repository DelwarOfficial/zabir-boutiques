-- Customer 360 backfill (C1) — seed-style bulk INSERT (idempotent via PK upsert).
-- Depends on the customers table created in 0073_customers_table.sql.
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
