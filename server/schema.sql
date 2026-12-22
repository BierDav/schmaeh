CREATE TABLE IF NOT EXISTS catalogs (
  project text NOT NULL,
  digest text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (project, digest)
);

CREATE TABLE IF NOT EXISTS catalog_commits (
  project text NOT NULL,
  catalog text NOT NULL,
  git_commit text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project, catalog, git_commit),
  FOREIGN KEY (project, catalog) REFERENCES catalogs (project, digest)
);

CREATE TABLE IF NOT EXISTS drafts (
  project text NOT NULL,
  catalog text NOT NULL,
  locale text NOT NULL,
  key text NOT NULL,
  source_signature text NOT NULL,
  value text NOT NULL,
  reviewed boolean NOT NULL,
  PRIMARY KEY (project, catalog, locale, key),
  FOREIGN KEY (project, catalog) REFERENCES catalogs (project, digest)
);

CREATE INDEX IF NOT EXISTS drafts_reviewed_translation_memory
  ON drafts (project, locale, key, source_signature) WHERE reviewed;

CREATE TABLE IF NOT EXISTS bundles (
  project text NOT NULL,
  channel text NOT NULL,
  catalog text NOT NULL,
  locale text NOT NULL,
  digest text NOT NULL,
  body text NOT NULL,
  PRIMARY KEY (project, channel, catalog, locale, digest),
  FOREIGN KEY (project, catalog) REFERENCES catalogs (project, digest)
);

CREATE TABLE IF NOT EXISTS releases (
  project text NOT NULL,
  channel text NOT NULL,
  catalog text NOT NULL,
  locale text NOT NULL,
  digest text NOT NULL,
  PRIMARY KEY (project, channel, catalog, locale),
  FOREIGN KEY (project, channel, catalog, locale, digest) REFERENCES bundles
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  subject text NOT NULL,
  provider text NOT NULL,
  profile jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS project_connections (
  project text PRIMARY KEY,
  provider text NOT NULL,
  host text NOT NULL,
  owner text NOT NULL,
  repo text NOT NULL,
  branch text NOT NULL DEFAULT 'main',
  catalog_path text NOT NULL DEFAULT '',
  default_channel text NOT NULL DEFAULT 'stable',
  default_locale text NOT NULL DEFAULT 'de-AT',
  linked_user_id text,
  linked_username text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_locales (
  project text NOT NULL,
  locale text NOT NULL,
  name text NOT NULL,
  parent_locale text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  glossary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project, locale)
);

ALTER TABLE project_connections
  ADD COLUMN IF NOT EXISTS auto_sync_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_sync_interval_minutes integer NOT NULL DEFAULT 1440,
  ADD COLUMN IF NOT EXISTS auto_translate_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_maintenance_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_maintenance_status text,
  ADD COLUMN IF NOT EXISTS last_maintenance_summary text;

CREATE TABLE IF NOT EXISTS translation_jobs (
  id text PRIMARY KEY,
  project text NOT NULL,
  locale text NOT NULL,
  locale_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'running',
  total_keys integer NOT NULL DEFAULT 0,
  completed_keys integer NOT NULL DEFAULT 0,
  failed_keys integer NOT NULL DEFAULT 0,
  current_chunk integer NOT NULL DEFAULT 0,
  total_chunks integer NOT NULL DEFAULT 0,
  message text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS translation_jobs_project_started
  ON translation_jobs (project, started_at DESC);

ALTER TABLE translation_jobs
  ADD COLUMN IF NOT EXISTS logs jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Per-account preferences. ai_api_key is AES-256-GCM encrypted (see server/settings.ts).
CREATE TABLE IF NOT EXISTS user_settings (
  subject text PRIMARY KEY,
  ui_locale text NOT NULL DEFAULT '',
  ai_base_url text NOT NULL DEFAULT '',
  ai_api_key text NOT NULL DEFAULT '',
  ai_model text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The server-wide agent model moved to account settings.
DELETE FROM app_settings WHERE key = 'ai_model';

-- API tokens act as the user who created them. Only the SHA-256 of a token is stored.
CREATE TABLE IF NOT EXISTS api_tokens (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  subject text NOT NULL,
  name text NOT NULL,
  hint text NOT NULL,
  profile jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at timestamptz
);

CREATE INDEX IF NOT EXISTS api_tokens_subject ON api_tokens (subject, created_at DESC);

-- When the server last renewed a login (see maintainLogins in server/auth.ts).
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS maintained_at timestamptz NOT NULL DEFAULT now();
