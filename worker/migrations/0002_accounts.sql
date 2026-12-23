-- Accounts on other services that a player has connected. Only the account's id
-- is kept: no email, photo, or access to the account.
CREATE TABLE identities (
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE UNIQUE INDEX identities_by_player ON identities (player_id, provider);

-- Extra keys for a player who signed in on another device. The first device
-- keeps using players.token_hash.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  player_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_player ON sessions (player_id);

-- Sign-ins in progress. Rows are used once and live for ten minutes.
CREATE TABLE sign_ins (
  key_hash     TEXT PRIMARY KEY,
  provider     TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  return_to    TEXT NOT NULL,
  verifier     TEXT,
  -- Filled in once the service has confirmed who this is.
  subject      TEXT,
  name         TEXT,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX sign_ins_expiry ON sign_ins (expires_at);
