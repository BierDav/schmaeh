# Schmäh

Schmäh reads translation dictionaries from Git and serves published translations to running applications. Its first integration is Heller, which uses Solid and `@solid-primitives/i18n`.

Schmäh uses Solid.js 2.0, Bun, and PostgreSQL. It is licensed under the [Apache License, Version 2.0](LICENSE).

## Develop

With Bun 1.4 and PostgreSQL running:

```sh
bun install --frozen-lockfile
createdb schmaeh
cp .env.example .env
bun run db:migrate
bun run start     # API, including GET /api/health
bun run dev       # in a second terminal; serves Solid with hot reload
```

Set `SCHMAEH_ADMIN_TOKEN` in `.env` to a strong, random value for the workspace and admin API. Set `DATABASE_URL` to your local PostgreSQL connection string. Run `bun run build` to produce the UI in `dist/`; the Bun server serves that build at `/`. Run `bun run check` and `bun test` locally. Run `bun scripts/smoke.ts` against a disposable migrated PostgreSQL database to test the complete import-to-delivery flow.

## Heller pilot

```sh
umask 077
bun run extract:heller --repo ../heller --ref HEAD --functions src/i18n/functions.json > /tmp/heller-catalog.json
```

Open the Schmäh workspace, import the generated file, and choose a target locale. Save a translation as a draft or approve it. The publish action makes approved entries available to the application. Keep the catalog file private. The extractor reads the specified Git commit rather than uncommitted changes and does not execute code from the repository.

Common positional function messages, including plural branches, become ICU patterns automatically. For an app-specific function, commit a portable ICU pattern and map its arguments or rich output in the app. See [function bindings](packages/client/README.md#function-messages).

The [npm client workspace](packages/client/README.md) explains how to consume published translations while keeping Heller's existing `t`, `tx`, and design-system locale signal. The [draft protocol](docs/protocol.md) defines client and admin APIs so future Kotlin and Rust SDKs can use the same data.

## AI drafts

Set `CLIPROXY_URL`, `CLIPROXY_MODEL`, and a dedicated `CLIPROXY_API_KEY` to generate drafts. [CLIProxyAPI's management key](https://help.router-for.me/management/apiv8) grants administrative access; use it in CLIProxyAPI to provision a client key. Schmäh sends the client key only to the configured inference endpoint. With no inference configuration you can still import, edit, review and publish manually.

Generate drafts for the current page to reuse matching reviewed translations from earlier catalog revisions first. Schmäh sends only missing entries to the configured model in a bounded batch. It rejects unknown keys and proposals that change placeholders. A person must approve generated drafts before publication.


## SDK releases

Run the GitHub **Release** workflow on `main` and pick a channel. It reserves the version and source commit, builds and checks that commit, publishes the npm tarball as an OCI artifact at `ghcr.io/bierdav/schmaeh-client:<version>`, and attaches the same tarball to a GitHub release. The workflow uses GitHub's Actions token to publish. Enable scheduled nightlies by setting the Actions repository variable `GHCR_PUBLISH_ENABLED=true`. Nightlies skip revisions without SDK changes. Use **Retry the latest reservation** to recover a failed release without changing its source or version.

Use the GitHub release URL for direct installs with Bun or npm:

```sh
bun add https://github.com/BierDav/schmaeh/releases/download/v0.1.0/schmaeh-client.tgz
```

To install a tarball fetched from GHCR, run `oras pull ghcr.io/bierdav/schmaeh-client:0.1.0` and then `bun add ./schmaeh-client.tgz`. The **Archive only** option limits a release to the GitHub download.
