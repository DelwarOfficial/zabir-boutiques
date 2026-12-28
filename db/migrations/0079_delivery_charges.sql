-- Delivery charges, confirmed by the owner: ৳70 inside Dhaka and ৳120 outside it.
-- Money is counted in integer paisa, so the values are 7000 and 12000.
--
-- Migration 0037 seeded 70 and 150 under these keys: seventy paisa, under one
-- taka, so checkout charged almost nothing for delivery.
--
-- The runner does not record V8 migrations in schema_migrations, so it applies
-- this file again on every run. It is therefore written to be safe to repeat:
-- it creates both settings where they are missing, replaces only the two values
-- the old seed left behind, and leaves any other value alone, so a charge the
-- staff set later in the settings panel is never overwritten.
INSERT INTO site_settings (key, value, type, label, description, group_name, sort_order, created_at, updated_at)
VALUES
  ('delivery_inside_dhaka_paisa', '7000', 'number', 'Delivery Inside Dhaka (paisa)', 'Flat delivery fee for Dhaka addresses, in paisa (৳70)', 'Shipping', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('delivery_outside_dhaka_paisa', '12000', 'number', 'Delivery Outside Dhaka (paisa)', 'Flat delivery fee for addresses outside Dhaka, in paisa (৳120)', 'Shipping', 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT(key) DO UPDATE SET
  value = CASE
    WHEN site_settings.key = 'delivery_inside_dhaka_paisa' AND site_settings.value = '70' THEN '7000'
    WHEN site_settings.key = 'delivery_outside_dhaka_paisa' AND site_settings.value = '150' THEN '12000'
    ELSE site_settings.value
  END,
  updated_at = CASE
    WHEN (site_settings.key = 'delivery_inside_dhaka_paisa' AND site_settings.value = '70')
      OR (site_settings.key = 'delivery_outside_dhaka_paisa' AND site_settings.value = '150')
    THEN CURRENT_TIMESTAMP
    ELSE site_settings.updated_at
  END;
