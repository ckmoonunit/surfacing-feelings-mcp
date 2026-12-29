-- Aggregate layout counter (src/counts.js). NOT APPLIED: no D1 database exists for this worker.
-- Create and bind it only after privacy.html section 8 is updated (NEED-TO-DO.md).
-- One row per UTC day and condition id. No IP, headers, request body, user agent or time of day.
CREATE TABLE IF NOT EXISTS layout_counts (
  day TEXT NOT NULL,
  condition_id TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, condition_id)
);
