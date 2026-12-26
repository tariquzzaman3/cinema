CREATE TABLE IF NOT EXISTS catalogue_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  active_generation TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS published_movies (
  generation_id TEXT NOT NULL,
  id TEXT NOT NULL,
  movie_json TEXT NOT NULL,
  magnet_uri TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(generation_id,id)
);
CREATE INDEX IF NOT EXISTS idx_published_movies_generation ON published_movies(generation_id);
