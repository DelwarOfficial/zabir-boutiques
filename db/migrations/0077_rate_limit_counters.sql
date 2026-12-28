-- RT-27: atomic rate-limit counters for critical routes. KV get/put is a
-- read-modify-write race (concurrent bursts overshoot the limit) and
-- deployments without a CACHE binding had no limiting at all on these
-- routes. The (key, window_id) PK makes the increment below atomic.
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  key TEXT NOT NULL,
  window_id INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (key, window_id)
);
