# Schmäh

Schmäh reads translation dictionaries from Git and serves published translations to running applications. Its first integration is Heller, which uses Solid and `@solid-primitives/i18n`.

Schmäh uses Solid.js 2.0, Bun, and PostgreSQL. It is licensed under the [Apache License, Version 2.0](LICENSE).

## Use it

- **Today** reports on all your apps at once: what AI could not write and why, which texts are worth a look, what is missing, and what AI wrote that nobody has read. "Not now" puts an item off until there is more of it.
- **Search** (⌘K or `/`) goes to any app, language or page by its name, and finds a text by what somebody saw in an app, with real values in it. Before you type, it offers where you were last.
- **A text** shows roughly where it appears, who wrote it and when, whether it is live, and what it said before. Type values as you see them ("12,50 €"); Schmäh puts the placeholder there.
- **One by one** goes through the texts that are worth a look, unread or missing. It can be done with the keyboard alone: `↵` sounds right, `E` change it, `W` other wordings, `S` skip, `⌘↵` save and go on; while typing, `⌥↓` skips and `⌥W` asks for other wordings. The same keys work in the list, and `?` shows all of them.
- **Add a language** opens the [preset library](#language-presets). Compare examples first, then try one on your app before adding it.
- **Voice** holds the tone instructions and the glossary of a language. The page opens with sentences of the app. Try a change on real texts before you save it; then AI can rewrite its own texts. Texts written by people stay, and Schmäh asks about those that no longer fit.
- **An app's page** lists its languages with their voice, progress and next step. It also has the texts the app itself has, what happened lately, and settings: how often to look for new texts, whether AI writes what is missing, and which image of the repository is its [icon](#app-icons).

Saving a text puts it live at once, and so does an AI run when it finishes. A saved text, a changed voice, an AI run, a removed language and a disconnected app can be taken back, and every earlier wording of a text can be used again. Schmäh marks AI's texts as worth a look when they break the glossary, use "Sie" where the voice says "du" or the other way round, are much too long for a button, are still English, may have picked the wrong meaning of a word such as "Open", or replace a sentence a person wrote.

To try it with sample data, fake AI and a fake Git host (needs Nix): `bun tests/ux/demo.ts start`.

## Language presets

1. Open **Add a language** and search by language, region, tag or form of address. Each built-in preset shows the same greeting, empty basket, button and error in its own style. Browsing them uses no AI or app texts.
2. Choose **Try it on** your app to preview up to 12 real texts with AI, drawn as the dialogs, forms, emails and notifications they probably belong to. Switch the whole screen between the new voice, the language it falls back to and the original, select a text to compare its wordings, find any other text of the app, or check a narrow screen, sample values and plurals. Texts worth a look are marked. A language you already have offers the same on its **Voice** page. Adjust the tone, glossary and fallback for this app. Only the final **Add** action creates a language. You can also add it without running a translation job.

Select **New preset** or **Make your own from this** to save a reusable voice. AI can generate the four examples from the sample sentences alone. If AI is unavailable, you can still save the preset. Everyone in the workspace can manage custom presets in **Settings → Presets for languages**. Each new language gets a copy, so edits and deletions leave existing apps unchanged. The command line exposes the same actions under `schmaeh presets`.

The examples and instructions are written for Schmäh. The [Mozilla localization community’s style guides](https://github.com/mozilla-l10n/styleguides) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) informed the forms of address. The approximate speaker counts and selected regions come from [Unicode CLDR 47 territory data](https://github.com/unicode-org/cldr-json/blob/47.0.0/cldr-json/cldr-core/supplemental/territoryInfo.json) under the [Unicode License](docs/UNICODE-LICENSE.txt). Run `bun scripts/speakers.ts` to refresh them. The browser formats numbers and dates using its locale data.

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

Set `SCHMAEH_ADMIN_TOKEN` in `.env` to a strong, random value for the workspace and admin API. Set `DATABASE_URL` to your local PostgreSQL connection string. Run `bun run build` to produce the UI in `dist/`; the Bun server serves that build at `/`. Run `bun run check` and `bun test` locally. Run `bun scripts/smoke.ts` against a disposable migrated PostgreSQL database to test the complete import-to-delivery flow, `bun scripts/smoke-publish.ts` to test that saves, imports and branches never take live texts out of an app, and `bun scripts/smoke-restart.ts` to test that a restart costs nobody work. GitHub Actions runs all three.

For OpenID Connect, set `OAUTH_ISSUER` and `OAUTH_CLIENT_ID`, a stable `OAUTH_SESSION_SECRET` and your provider's `OAUTH_CLIENT_SECRET` if required. Set `OAUTH_PROVIDER_NAME` for the sign-in label and `OAUTH_SCOPES` to match the provider. Set `GITEA_URL` to your Gitea origin to use linked Gitea accounts. You can also enter a server manually when connecting a repository.

## Heller pilot

```sh
umask 077
bun run extract:heller --repo ../heller --ref HEAD --functions src/i18n/functions.json > /tmp/heller-catalog.json
```

Import the generated file with `schmaeh catalogs import heller --git-commit <commit> --catalog @/tmp/heller-catalog.json`, or connect the repository in the workspace and let Schmäh read its texts itself. Keep the catalog file private. The extractor reads the specified Git commit rather than uncommitted changes and does not execute code from the repository.

Common positional function messages, including plural branches, become ICU patterns automatically. For an app-specific function, commit a portable ICU pattern and map its arguments or rich output in the app. See [function bindings](packages/client/README.md#function-messages).

The [npm client workspace](packages/client/README.md) explains how to consume published translations while keeping Heller's existing `t`, `tx`, and design-system locale signal. The [draft protocol](docs/protocol.md) defines client and admin APIs so future Kotlin and Rust SDKs can use the same data. The [Kotlin Multiplatform SDK](packages/kotlin/README.md) consumes the same data on Android, the JVM and Compose Multiplatform, and its Gradle plugin builds catalogs from Compose `strings.xml`.

An app can also ship the translations that are current when CI builds it, so that it is translated before it reaches Schmäh. Native apps contain every language, and web apps load only the one they show. See [npm](packages/client/README.md#bundled-translations) and [Kotlin](packages/kotlin/README.md#bundled-translations). For anything else, `schmaeh delivery snapshot <project> <channel> --catalog @catalog.json` prints the same data.

## AI

Set `CLIPROXY_URL`, `CLIPROXY_MODEL`, and a dedicated `CLIPROXY_API_KEY` to let AI translate. [CLIProxyAPI's management key](https://help.router-for.me/management/apiv8) grants administrative access; use it in CLIProxyAPI to provision a client key. Schmäh sends the client key only to the configured inference endpoint. Without AI, people can still write every text themselves.

Each signed-in user can override this under **Account** in the profile menu. They can
enter their own proxy URL (HTTPS only), API key and model, or change only the model. Agents a
user starts, and scheduled syncs of projects that user connected, use that user's settings. Admin
API calls and Schmäh's own catalog use the `CLIPROXY_*` defaults. The server never sends its own
key to a URL a user entered. User API keys are encrypted at rest (AES-256-GCM) with a key derived
from `SCHMAEH_SECRETS_KEY`. If that variable is not set, the server derives the key from
`OAUTH_SESSION_SECRET`, `SESSION_SECRET`, `SCHMAEH_ADMIN_TOKEN` or `OAUTH_CLIENT_SECRET`, in that
order. Set `SCHMAEH_SECRETS_KEY` to a random value of at least 16 characters. Changing it makes
saved keys unreadable, and users have to enter them again. The account page also stores the
interface language and shows the user's profile and linked Git accounts.

An AI run first carries over the translations of texts that did not change since the last revision, then sends only what is missing to the model, in bounded batches. It rejects answers that change placeholders; those texts stay missing and show up under "worth a look". The rest goes live when the run finishes, and Schmäh remembers that AI wrote it and whether a person has read it. An answer that cannot be read is asked for once more; the server log says what was wrong with it. When the server stops for a new version, the next one goes on with the runs by itself. A run that could not translate anything counts as failed and says why.

Whether AI writes on its own is a setting of each app. Every fetch follows it, on a schedule or by hand: AI writes what is missing, or leaves it to people. What did not change is carried over and goes live either way.

## App icons

Schmäh looks for an app's icon among the images of its repository: first in the usual places (`public/icon.svg`, `favicon.png`, an Android, iOS or Tauri project's launcher icon and so on), then what `index.html` links to. If it picks the wrong one, choose another under **Settings → Icon**, or with `schmaeh icons set`. Schmäh remembers the path of the image, so a new version of the file is a new icon after the next fetch. It reads SVG, PNG, JPEG, WebP, GIF, ICO and ICNS, up to 4 MB.

The server keeps a small WebP copy of the icon in an S3 bucket and its [BlurHash](https://blurha.sh) in the database, so that a page has the colours of all icons at once and each browser loads a picture only once. Set `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Without a bucket, apps show their first letter. The bucket can be emptied at any time; Schmäh then reads the images from Git again.

SVGs are drawn by [resvg](https://github.com/thx/resvg-js), which is under the [Mozilla Public License 2.0](https://github.com/thx/resvg-js/blob/main/LICENSE).

## Command line and agents

The `schmaeh` command does everything the workspace can, so agents can work on your behalf. It prints JSON and is a standalone executable, compiled ahead of time with Bun and packaged with Nix:

```sh
export SCHMAEH_URL=https://schmaeh.example.com SCHMAEH_TOKEN_FILE=~/.config/schmaeh/token
nix run github:BierDav/schmaeh -- projects list
nix run github:BierDav/schmaeh -- translations list my-app de-AT --missing
```

An agent that changed texts on a branch publishes them like this, with the catalog its build generates:

```sh
schmaeh texts push my-app de-AT --catalog @catalog.json --dry-run                 # what is missing, with context
schmaeh texts push my-app de-AT --catalog @catalog.json --messages @german.json --git-commit "$(git rev-parse HEAD)"
```

That gives the branch its own release and leaves the main version alone. After the merge, CI runs the same with `--main` and without `--messages` before it deploys.

`schmaeh --help` lists every command. Create the token under **Account → Access for the command line** in the profile menu. It acts as you until it expires or you revoke it, also after you sign out or lose access at the sign-in provider. It cannot create more tokens. For CI, choose the apps a token works for: it then reaches only their texts, languages and agents, not your account, other apps or the repository connection. Private repositories are read with the Git accounts linked to your latest sign-in.

That login does not depend on the browser session. While you have an API token or a connected project, the server renews it every day, also after you sign out. It ends when the sign-in provider ends it (Logto: 180 days after you signed in), and signing in again starts a new one. If it has ended, syncs of private repositories say so; `SCHMAEH_GIT_TOKEN` works for `projects sync` and `repos list` in the meantime. To end it yourself, revoke your API tokens, disconnect your projects and sign out. The provider must allow the `offline_access` scope.

Every operation is defined once, in [`shared/actions.ts`](shared/actions.ts). The UI calls the server only through these actions, and the CLI's commands are generated from them. `bun run check` fails when UI code reaches the server any other way, so a new UI feature is always a CLI command too.

## Translate Schmäh

The workspace ships English and loads translations for its exact build from its own delivery API. Choose the language in the profile menu; it says so when there are no texts in that language yet. The service image imports its own texts as the project `schmaeh` when it starts. Where that project has Austrian German, new texts come from [`scripts/schmaeh-de-AT.json`](scripts/schmaeh-de-AT.json) before AI writes what is left. That file only fills gaps: once a text is there, change it in Schmäh.

To do that by hand, import the catalog under the project `schmaeh`, using the running image's source commit:

```sh
bun scripts/self-catalog.ts --ref "$revision" > schmaeh-catalog.json
```

For the initial German publication, `bun scripts/self-catalog.ts --ref "$revision" --format de-AT` emits the reviewed messages for `PUT /api/projects/schmaeh/catalogs/<digest>/drafts/de-AT`. Saving them puts them live.

## Service image

Every push to `main` is a release: once the tests pass, GitHub Actions publishes both Linux architectures at `ghcr.io/bierdav/schmaeh:main` and `ghcr.io/bierdav/schmaeh:sha-<full-commit>`. A platform that follows the digest of `main`, with Renovate for example, rolls out every push by itself. The image serves the UI and API on port 3000. Set `DATABASE_URL` and `SCHMAEH_ADMIN_TOKEN`, and run `bun server/migrate.js` in the image before starting the service. Send it `SIGTERM` to stop it, and give it 30 seconds.

## SDK releases

Run the GitHub **Release** workflow on `main` and pick a channel. It reserves the version and source commit, builds and checks that commit, publishes the npm tarball at `ghcr.io/bierdav/schmaeh-client:<version>` and the Kotlin static Maven repository at `ghcr.io/bierdav/schmaeh-kotlin:<version>`, and attaches both tarballs (`schmaeh-client.tgz` and `schmaeh-kotlin-maven.tgz`) to a GitHub release. The workflow uses GitHub's Actions token to publish. Enable scheduled nightlies by setting the Actions repository variable `GHCR_PUBLISH_ENABLED=true`. Nightlies skip revisions without SDK changes. Use **Retry the latest reservation** to recover a failed release without changing its source or version.

Use the GitHub release URL for direct installs with Bun or npm:

```sh
bun add https://github.com/BierDav/schmaeh/releases/download/v0.1.0/schmaeh-client.tgz
```

To install archives fetched from GHCR, run `oras pull ghcr.io/bierdav/schmaeh-client:0.1.0` (then `bun add ./schmaeh-client.tgz`) or `oras pull ghcr.io/bierdav/schmaeh-kotlin:0.1.0` (then extract `schmaeh-kotlin-maven.tgz` for Gradle; see [`packages/kotlin/README.md`](packages/kotlin/README.md)). The **Archive only** option limits a release to the GitHub download.
