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

-- Only ever imported for a branch of the app. The latest texts of a project are never a branch's.
ALTER TABLE catalog_commits
  ADD COLUMN IF NOT EXISTS branch boolean NOT NULL DEFAULT false;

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

-- handed_over: set when a server stops while the agent runs, so that the next server goes on with it, with the AI of
-- started_by; NULL for the server's own.
ALTER TABLE translation_jobs
  ADD COLUMN IF NOT EXISTS handed_over boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS started_by text;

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

-- The only projects a token may use; NULL for everything its user can do.
ALTER TABLE api_tokens
  ADD COLUMN IF NOT EXISTS projects text[];

-- When the server last renewed a login (see maintainLogins in server/auth.ts).
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS maintained_at timestamptz NOT NULL DEFAULT now();

-- Who or what wrote a text and when, what looks odd about it (server/texts.ts), and which person has looked
-- at it. origin is 'ai', 'human' or 'cli' (a person's API token); NULL for texts from before this was recorded.
ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS origin text,
  ADD COLUMN IF NOT EXISTS author text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS concern text,
  ADD COLUMN IF NOT EXISTS concern_detail jsonb,
  ADD COLUMN IF NOT EXISTS checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_by text,
  -- Which voice AI wrote it in (voiceMark in server/texts.ts); NULL for people and for texts from before this was recorded.
  ADD COLUMN IF NOT EXISTS voice text;

CREATE INDEX IF NOT EXISTS drafts_unseen ON drafts (project, catalog, locale) WHERE origin = 'ai' AND checked_at IS NULL;

-- Every change to a text that already existed or that a person wrote. "before" is the whole earlier row, so a
-- change can be taken back; NULL when there was no text.
CREATE TABLE IF NOT EXISTS text_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project text NOT NULL,
  catalog text NOT NULL,
  locale text NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  before jsonb,
  origin text NOT NULL,
  author text,
  job_id text,
  changed_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz
);

CREATE INDEX IF NOT EXISTS text_changes_text ON text_changes (project, locale, key, id DESC);
CREATE INDEX IF NOT EXISTS text_changes_job ON text_changes (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS text_changes_recent ON text_changes (project, id DESC);

-- What AI wrote for a text that could not be used, because it lost a value or broke a plural.
CREATE TABLE IF NOT EXISTS rejected_texts (
  project text NOT NULL,
  catalog text NOT NULL,
  locale text NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  rejected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project, catalog, locale, key)
);

-- A removed language keeps its instructions and glossary, so it can be brought back.
ALTER TABLE project_locales
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  -- When the instructions or the glossary last changed. AI's texts from before still have the old voice.
  ADD COLUMN IF NOT EXISTS voice_changed_at timestamptz;

-- Why an agent or a sync failed, as a code the UI can explain (server/problems.ts).
ALTER TABLE translation_jobs
  ADD COLUMN IF NOT EXISTS problem text,
  ADD COLUMN IF NOT EXISTS reused_keys integer NOT NULL DEFAULT 0,
  -- Wrote AI's own texts again instead of missing ones.
  ADD COLUMN IF NOT EXISTS rewrites boolean NOT NULL DEFAULT false,
  -- Not an agent of this server: somebody else's texts that came in with `texts push`.
  ADD COLUMN IF NOT EXISTS pushed boolean NOT NULL DEFAULT false;
ALTER TABLE project_connections
  ADD COLUMN IF NOT EXISTS problem text,
  ADD COLUMN IF NOT EXISTS synced_at timestamptz;

-- What a person put off in the report. It comes back when there is more of it than there was.
CREATE TABLE IF NOT EXISTS set_aside (
  subject text NOT NULL,
  item text NOT NULL,
  amount integer NOT NULL DEFAULT 0,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject, item)
);

-- What happened to a language as a whole, so that it is visible and a voice can be taken back.
CREATE TABLE IF NOT EXISTS language_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project text NOT NULL,
  locale text NOT NULL,
  what text NOT NULL,
  -- The voice before the change: name, parentLocale, instructions, glossary.
  before jsonb,
  author text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS language_changes_recent ON language_changes (project, id DESC);

-- Apps somebody disconnected, with the whole connection, so that one click brings them back.
CREATE TABLE IF NOT EXISTS disconnected_projects (
  project text PRIMARY KEY,
  connection jsonb NOT NULL,
  author text,
  disconnected_at timestamptz NOT NULL DEFAULT now()
);

-- The picture people know an app by. icon_path is the file somebody chose in the repository; empty leaves the choice to Schmäh.
ALTER TABLE project_connections
  ADD COLUMN IF NOT EXISTS icon_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS icon_checked_at timestamptz;

-- The icon in use. The picture is in S3 under icons/<project>/<blob>.webp; blob is the hash Git gives the file.
CREATE TABLE IF NOT EXISTS project_icons (
  project text PRIMARY KEY,
  path text NOT NULL,
  blob text NOT NULL,
  blurhash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Voices people made to use for languages in any app (shared/presets.ts). Those Schmäh comes with are in server/built-in-presets.ts.
-- A language gets a copy, so nothing refers to a row here.
CREATE TABLE IF NOT EXISTS presets (
  id text PRIMARY KEY,
  name text NOT NULL,
  locale text NOT NULL,
  instructions text NOT NULL DEFAULT '',
  glossary jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- What `sampleTexts` sound like in it; empty until AI has written them.
  samples jsonb NOT NULL DEFAULT '[]'::jsonb,
  author text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
