CREATE TABLE IF NOT EXISTS pipeline_events (
  id TEXT PRIMARY KEY,
  workflow TEXT NOT NULL,
  step TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','success','failed','cancelled','skipped')),
  message TEXT,
  run_id TEXT,
  run_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_events_created ON pipeline_events(created_at DESC);
