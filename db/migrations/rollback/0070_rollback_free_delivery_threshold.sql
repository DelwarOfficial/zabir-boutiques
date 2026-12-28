-- Rolling back the free-delivery threshold: revert the value to 0 (disabled)
-- rather than deleting the row — checkout and /cart read the key.
UPDATE site_settings SET value = '0', updated_at = CURRENT_TIMESTAMP WHERE key = 'commerce.free_delivery_threshold_paisa';
