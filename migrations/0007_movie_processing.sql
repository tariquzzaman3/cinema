CREATE TABLE IF NOT EXISTS movie_processing (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  year TEXT,
  source_type TEXT NOT NULL CHECK(source_type IN ('manual','discovery','imported')),
  current_step TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movie_processing_updated ON movie_processing(updated_at DESC);
CREATE TABLE IF NOT EXISTS movie_processing_events (
  id TEXT PRIMARY KEY,
  movie_id TEXT NOT NULL REFERENCES movie_processing(id) ON DELETE CASCADE,
  step_key TEXT NOT NULL,
  step_label TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT,
  run_id TEXT,
  run_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movie_processing_events_movie ON movie_processing_events(movie_id,created_at ASC);
CREATE INDEX IF NOT EXISTS idx_movie_processing_events_created ON movie_processing_events(created_at DESC);
