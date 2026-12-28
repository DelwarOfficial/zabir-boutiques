-- Delivery charges, confirmed by the owner: ৳70 inside Dhaka, ৳120 outside it.
-- Money is counted in integer paisa, so the values are 7000 and 12000.
-- Migration 0037 seeded 70 and 150 under these keys: seventy paisa, under one
-- taka, so checkout charged almost nothing for delivery. One upsert sets both
-- keys on every database, whether the rows hold the old seed or another
-- number, or are missing altogether.
INSERT INTO site_settings (key, value, type, label, description, group_name, sort_order, created_at, updated_at)
VALUES
  ('delivery_inside_dhaka_paisa', '7000', 'number', 'Delivery Inside Dhaka (paisa)', 'Flat delivery fee for Dhaka addresses, in paisa (৳70)', 'Shipping', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('delivery_outside_dhaka_paisa', '12000', 'number', 'Delivery Outside Dhaka (paisa)', 'Flat delivery fee for addresses outside Dhaka, in paisa (৳120)', 'Shipping', 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT(key) DO UPDATE
SET value = excluded.value, label = excluded.label, description = excluded.description, updated_at = CURRENT_TIMESTAMP;
