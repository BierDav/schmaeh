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

The [npm client workspace](packages/client/README.md) explains how to consume published translations while keeping Heller's existing `t`, `tx`, and design-system locale signal. The [draft protocol](docs/protocol.md) defines client and admin APIs so future Kotlin and Rust SDKs can use the same data. The [Kotlin Multiplatform SDK](packages/kotlin/README.md) consumes the same data on Android, the JVM and Compose Multiplatform, and its Gradle plugin builds catalogs from Compose `strings.xml`.

## AI drafts

Set `CLIPROXY_URL`, `CLIPROXY_MODEL`, and a dedicated `CLIPROXY_API_KEY` to generate drafts. [CLIProxyAPI's management key](https://help.router-for.me/management/apiv8) grants administrative access; use it in CLIProxyAPI to provision a client key. Schmäh sends the client key only to the configured inference endpoint. With no inference configuration you can still import, edit, review and publish manually.

Each signed-in user can override this under **Account settings** in the profile menu. They can
enter their own proxy URL (HTTPS only), API key and model, or change only the model. Agents a
user starts, and scheduled syncs of projects that user connected, use that user's settings. Admin
API calls and Schmäh's own catalog use the `CLIPROXY_*` defaults. The server never sends its own
key to a URL a user entered. User API keys are encrypted at rest (AES-256-GCM) with a key derived
from `SCHMAEH_SECRETS_KEY`. If that variable is not set, the server derives the key from
`OAUTH_SESSION_SECRET`, `SESSION_SECRET`, `SCHMAEH_ADMIN_TOKEN` or `OAUTH_CLIENT_SECRET`, in that
order. Set `SCHMAEH_SECRETS_KEY` to a random value of at least 16 characters. Changing it makes
saved keys unreadable, and users have to enter them again. The account page also stores the
interface language and shows the user's profile and linked Git accounts.

Generate drafts for the current page to reuse matching reviewed translations from earlier catalog revisions first. Schmäh sends only missing entries to the configured model in a bounded batch. It rejects unknown keys and proposals that change placeholders. A person must approve generated drafts before publication.

## Command line and agents

The `schmaeh` command does everything the workspace can, so agents can work on your behalf. It prints JSON and is a standalone executable, compiled ahead of time with Bun and packaged with Nix:

```sh
export SCHMAEH_URL=https://schmaeh.example.com SCHMAEH_TOKEN_FILE=~/.config/schmaeh/token
nix run github:BierDav/schmaeh -- projects list
nix run github:BierDav/schmaeh -- translations list my-app de-AT --missing
```

`schmaeh --help` lists every command. Create the token under **Account settings → API tokens** in the profile menu. It acts as you until it expires or you revoke it, also after you sign out or lose access at the sign-in provider. It cannot create more tokens. Private repositories are read with the Git accounts linked to your latest sign-in.

That login does not depend on the browser session. While you have an API token or a connected project, the server renews it every day, also after you sign out. It ends when the sign-in provider ends it (Logto: 180 days after you signed in), and signing in again starts a new one. If it has ended, syncs of private repositories say so; `SCHMAEH_GIT_TOKEN` works for `projects sync` and `repos list` in the meantime. To end it yourself, revoke your API tokens, disconnect your projects and sign out. The provider must allow the `offline_access` scope.

Every operation is defined once, in [`shared/actions.ts`](shared/actions.ts). The UI calls the server only through these actions, and the CLI's commands are generated from them. `bun run check` fails when UI code reaches the server any other way, so a new UI feature is always a CLI command too.

## Translate Schmäh

The workspace ships English and loads translations for its exact build from its own delivery API. Use the language selector to switch to Austrian German after publishing that locale. The workspace locale and the catalog's target locale are independent.

Export and import the catalog under the project `schmaeh` and channel `stable`, using the running image's source commit:

```sh
bun scripts/self-catalog.ts --ref "$revision" > schmaeh-catalog.json
```

For the initial German publication, `bun scripts/self-catalog.ts --ref "$revision" --format de-AT` emits the reviewed messages for `PUT /api/projects/schmaeh/catalogs/<digest>/drafts/de-AT`. Then publish from the workspace. Subsequent edits can go through Schmäh's regular review and publish flow. Enter `schmaeh` as the project and leave the digest blank to reopen the imported catalog for the current build.

## Service image

GitHub Actions publishes both Linux architectures at `ghcr.io/bierdav/schmaeh:sha-<full-commit>`. The image serves the UI and API on port 3000. Set `DATABASE_URL` and `SCHMAEH_ADMIN_TOKEN`, and run `bun server/migrate.js` in the image before starting the service.

## SDK releases

Run the GitHub **Release** workflow on `main` and pick a channel. It reserves the version and source commit, builds and checks that commit, publishes the npm tarball at `ghcr.io/bierdav/schmaeh-client:<version>` and the Kotlin static Maven repository at `ghcr.io/bierdav/schmaeh-kotlin:<version>`, and attaches both tarballs (`schmaeh-client.tgz` and `schmaeh-kotlin-maven.tgz`) to a GitHub release. The workflow uses GitHub's Actions token to publish. Enable scheduled nightlies by setting the Actions repository variable `GHCR_PUBLISH_ENABLED=true`. Nightlies skip revisions without SDK changes. Use **Retry the latest reservation** to recover a failed release without changing its source or version.

Use the GitHub release URL for direct installs with Bun or npm:

```sh
bun add https://github.com/BierDav/schmaeh/releases/download/v0.1.0/schmaeh-client.tgz
```

To install archives fetched from GHCR, run `oras pull ghcr.io/bierdav/schmaeh-client:0.1.0` (then `bun add ./schmaeh-client.tgz`) or `oras pull ghcr.io/bierdav/schmaeh-kotlin:0.1.0` (then extract `schmaeh-kotlin-maven.tgz` for Gradle; see [`packages/kotlin/README.md`](packages/kotlin/README.md)). The **Archive only** option limits a release to the GitHub download.
