CREATE TABLE IF NOT EXISTS film_history (
  id TEXT PRIMARY KEY,
  movie_id TEXT NOT NULL,
  movie_title TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('manual','imported')),
  action TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_film_history_created ON film_history(created_at DESC);