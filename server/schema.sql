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
