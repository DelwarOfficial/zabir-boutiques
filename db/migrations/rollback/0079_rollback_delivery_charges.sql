-- Rolling back the delivery charges: restore the values every database made
-- from these migrations held before 0079 (the 0037 seed), rather than deleting
-- the rows, which checkout and the storefront read.
UPDATE site_settings
SET value = CASE key WHEN 'delivery_inside_dhaka_paisa' THEN '70' ELSE '150' END, updated_at = CURRENT_TIMESTAMP
WHERE key IN ('delivery_inside_dhaka_paisa', 'delivery_outside_dhaka_paisa');
