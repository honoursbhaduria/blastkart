-- Email + password sign-in: scrypt hash per player (null = guest / code-only account) and password-reset codes.
-- {{schema}} is replaced with the configured schema. Idempotent.
ALTER TABLE {{schema}}.players ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE {{schema}}.login_codes DROP CONSTRAINT IF EXISTS login_codes_purpose_check;
ALTER TABLE {{schema}}.login_codes ADD CONSTRAINT login_codes_purpose_check CHECK (purpose IN ('link', 'login', 'reset'));
