-- Blastkart accounts: players, device sessions, friendships, email login codes.
-- {{schema}} is replaced with the configured schema (DB_SCHEMA, default public). Idempotent.
CREATE TABLE IF NOT EXISTS {{schema}}.players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id text NOT NULL UNIQUE,
  name text NOT NULL,
  name_lower text NOT NULL UNIQUE,
  email text UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  profile jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);

-- one row per signed-in device; only the sha256 of the token is stored
CREATE TABLE IF NOT EXISTS {{schema}}.sessions (
  token_hash text PRIMARY KEY,
  player_id uuid NOT NULL REFERENCES {{schema}}.players(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_player_idx ON {{schema}}.sessions (player_id);

-- one row per pair (either direction): pending request or accepted friendship
CREATE TABLE IF NOT EXISTS {{schema}}.friendships (
  requester uuid NOT NULL REFERENCES {{schema}}.players(id) ON DELETE CASCADE,
  addressee uuid NOT NULL REFERENCES {{schema}}.players(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (requester, addressee),
  CHECK (requester <> addressee)
);
CREATE UNIQUE INDEX IF NOT EXISTS friendships_pair_uq ON {{schema}}.friendships (LEAST(requester, addressee), GREATEST(requester, addressee));
CREATE INDEX IF NOT EXISTS friendships_addressee_idx ON {{schema}}.friendships (addressee);

-- 6-digit email codes (link an email to this account / restore the account on another device)
CREATE TABLE IF NOT EXISTS {{schema}}.login_codes (
  email text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('link', 'login')),
  player_id uuid REFERENCES {{schema}}.players(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, purpose)
);
