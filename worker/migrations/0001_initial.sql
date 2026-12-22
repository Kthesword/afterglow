CREATE TABLE players (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_played INTEGER NOT NULL
);
CREATE INDEX players_last_played ON players (last_played);

CREATE TABLE runs (
  id          TEXT PRIMARY KEY,
  player_id   TEXT NOT NULL,
  mode        TEXT NOT NULL CHECK (mode IN ('classic', 'relaxed', 'daily')),
  day         TEXT NOT NULL,
  seed        INTEGER NOT NULL,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  score       INTEGER
);
CREATE UNIQUE INDEX runs_one_daily ON runs (player_id, day) WHERE mode = 'daily';
CREATE INDEX runs_by_player ON runs (player_id, finished_at);
CREATE INDEX runs_board ON runs (mode, score DESC, finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX runs_recent ON runs (mode, finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX runs_daily ON runs (day, score DESC, finished_at) WHERE mode = 'daily';
CREATE INDEX runs_unfinished ON runs (started_at) WHERE finished_at IS NULL;

CREATE TABLE daily (
  day  TEXT PRIMARY KEY,
  seed INTEGER NOT NULL
);

-- Running totals, so the home screen never has to count whole tables.
CREATE TABLE totals (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  players INTEGER NOT NULL DEFAULT 0,
  games   INTEGER NOT NULL DEFAULT 0
);
INSERT INTO totals (id) VALUES (1);
