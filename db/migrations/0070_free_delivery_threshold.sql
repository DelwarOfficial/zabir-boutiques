-- Free-delivery threshold (L5) — server-authoritative, 0 disables the feature.
-- The /cart progress bar previously promised a hardcoded ৳5000 that checkout
-- never honored; this setting makes both sides agree.
INSERT INTO site_settings (key, value, type, label, description, group_name, sort_order, created_at, updated_at)
VALUES ('commerce.free_delivery_threshold_paisa', '0', 'number', 'Free Delivery Threshold (paisa)', 'Orders at or above this subtotal get free delivery. 0 disables free delivery.', 'Shipping', 3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT(key) DO NOTHING;
