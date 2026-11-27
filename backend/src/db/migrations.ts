import type { Dialect } from "./database.js";

/**
 * RAWFACE schema, per database dialect. Embedded in code (not .sql files) so the single-file
 * ForgeBase bundle carries its own migrations.
 *
 * Privacy note: no photographs, analysis text, exact ages, names or email addresses are stored.
 * The server keeps only what it needs for authentication, subscriptions, rate limiting and usage
 * accounting. Deleting a user cascades to every row that references them.
 */
export interface Migration {
  name: string;
  sql: string;
}

const POSTGRES: Migration[] = [
  {
    name: "001_initial",
    sql: `
CREATE TABLE users (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  apple_sub                TEXT NOT NULL UNIQUE,
  -- Sign in with Apple refresh token, AES-256-GCM encrypted with DATA_ENCRYPTION_KEY; only used
  -- to revoke the Apple credential when the user deletes their account.
  apple_refresh_token_enc  TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   UUID NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE subscriptions (
  original_transaction_id  TEXT PRIMARY KEY,
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id               TEXT NOT NULL,
  environment              TEXT NOT NULL,
  expires_at               TIMESTAMPTZ,
  revoked_at               TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_user_idx ON subscriptions (user_id);

CREATE TABLE analysis_requests (
  id                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                       TEXT NOT NULL CHECK (status IN (
                                 'pending', 'succeeded', 'image_rejected', 'refused',
                                 'policy_blocked', 'failed')),
  age_group                    TEXT NOT NULL CHECK (age_group IN ('teen', 'young_adult', 'adult')),
  depth                        TEXT NOT NULL CHECK (depth IN ('standard', 'detailed')),
  prompt_version               TEXT NOT NULL,
  model                        TEXT,
  attempts                     INTEGER NOT NULL DEFAULT 0,
  input_tokens                 INTEGER NOT NULL DEFAULT 0,
  output_tokens                INTEGER NOT NULL DEFAULT 0,
  cache_read_input_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_creation_input_tokens  INTEGER NOT NULL DEFAULT 0,
  policy_items_removed         INTEGER NOT NULL DEFAULT 0,
  latency_ms                   INTEGER,
  error_code                   TEXT,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at                 TIMESTAMPTZ
);
CREATE INDEX analysis_requests_user_created_idx ON analysis_requests (user_id, created_at DESC);
CREATE INDEX analysis_requests_pending_idx ON analysis_requests (created_at) WHERE status = 'pending';
`,
  },
];

// SQLite: UUIDs and timestamps are TEXT. Defaults produce a v4 UUID and an ISO 8601 UTC timestamp
// in the same format as JavaScript's toISOString(), so text comparison orders them correctly.
const UUID_DEFAULT = `(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))))`;
const NOW_DEFAULT = `(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

const SQLITE: Migration[] = [
  {
    name: "001_initial",
    sql: `
CREATE TABLE users (
  id                       TEXT PRIMARY KEY DEFAULT ${UUID_DEFAULT},
  apple_sub                TEXT NOT NULL UNIQUE,
  apple_refresh_token_enc  TEXT,
  created_at               TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
  last_seen_at             TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
);

CREATE TABLE refresh_tokens (
  id          TEXT PRIMARY KEY DEFAULT ${UUID_DEFAULT},
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
  revoked_at  TEXT
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE subscriptions (
  original_transaction_id  TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id               TEXT NOT NULL,
  environment              TEXT NOT NULL,
  expires_at               TEXT,
  revoked_at               TEXT,
  updated_at               TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
);
CREATE INDEX subscriptions_user_idx ON subscriptions (user_id);

CREATE TABLE analysis_requests (
  id                           TEXT PRIMARY KEY DEFAULT ${UUID_DEFAULT},
  user_id                      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                       TEXT NOT NULL CHECK (status IN (
                                 'pending', 'succeeded', 'image_rejected', 'refused',
                                 'policy_blocked', 'failed')),
  age_group                    TEXT NOT NULL CHECK (age_group IN ('teen', 'young_adult', 'adult')),
  depth                        TEXT NOT NULL CHECK (depth IN ('standard', 'detailed')),
  prompt_version               TEXT NOT NULL,
  model                        TEXT,
  attempts                     INTEGER NOT NULL DEFAULT 0,
  input_tokens                 INTEGER NOT NULL DEFAULT 0,
  output_tokens                INTEGER NOT NULL DEFAULT 0,
  cache_read_input_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_creation_input_tokens  INTEGER NOT NULL DEFAULT 0,
  policy_items_removed         INTEGER NOT NULL DEFAULT 0,
  latency_ms                   INTEGER,
  error_code                   TEXT,
  created_at                   TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
  completed_at                 TEXT
);
CREATE INDEX analysis_requests_user_created_idx ON analysis_requests (user_id, created_at DESC);
CREATE INDEX analysis_requests_pending_idx ON analysis_requests (created_at) WHERE status = 'pending';
`,
  },
];

export const MIGRATIONS: Record<Dialect, Migration[]> = { postgres: POSTGRES, sqlite: SQLITE };
