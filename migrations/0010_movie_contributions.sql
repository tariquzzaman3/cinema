CREATE TABLE IF NOT EXISTS movie_contributions (
  id TEXT PRIMARY KEY,
  normalized_title TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  year TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  result_message TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movie_contributions_updated ON movie_contributions(updated_at DESC);

CREATE TABLE IF NOT EXISTS movie_contribution_events (
  id TEXT PRIMARY KEY,
  contribution_id TEXT NOT NULL REFERENCES movie_contributions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movie_contribution_events_item ON movie_contribution_events(contribution_id, created_at ASC);
