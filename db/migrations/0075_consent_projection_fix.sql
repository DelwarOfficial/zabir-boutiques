-- RT-14: repair customers.marketing_consent from the consent ledger.
-- The 0074 backfill seeded the flag from an unordered LIMIT 1 row and
-- nothing kept it synchronized afterwards, so later grants/revocations
-- were invisible (or inverted) in staff customer lists.
UPDATE customers
SET marketing_consent = COALESCE(
      (SELECT granted FROM customer_marketing_consent c WHERE c.phone = customers.phone ORDER BY c.created_at DESC LIMIT 1),
      0),
    updated_at = datetime('now')
WHERE EXISTS (SELECT 1 FROM customer_marketing_consent c WHERE c.phone = customers.phone);
