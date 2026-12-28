-- Rollback of 0075 is a no-op by design: 0075 only repairs derived
-- projection values from the consent ledger, which remains the source
-- of truth. Reverting would reintroduce stale/inverted flags.
SELECT 1;
