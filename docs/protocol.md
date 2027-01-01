# Draft delivery protocol v1

The application ships its source dictionary and the digest of the source catalog built from the same Git commit. It can also ship [the translations published when it was built](#bundled-translations). If there is no published translation for that catalog, the application runs with those and its bundled source. A translation correction can ship without rebuilding the application. Older app versions keep their own release pointers and bundles.

All hashes below are lowercase SHA-256 hex of the UTF-8 bytes of [RFC 8785 canonical JSON](https://www.rfc-editor.org/rfc/rfc8785). Git commits record provenance and are excluded from content hashes. Projects and channels are 1–64 lowercase letters, digits or hyphens, starting and ending with a letter or digit. Locales are canonical BCP 47 base tags without extensions or private use.

## Private catalog

```json
{
  "v": 1,
  "sourceLocale": "en",
  "entries": {
    "demo.title": {"kind": "text", "source": "Files"},
    "demo.owner": {"kind": "template", "source": "Owned by {{ name }}", "context": "The name belongs to the owner of the file."},
    "demo.files": {"kind": "icu", "source": "{count, plural, one {# file} other {# files}}", "args": [{"name": "count", "type": "number"}]},
    "demo.localOnly": {"kind": "local"}
  }
}
```

A dotted key names a leaf; each segment matches `[A-Za-z0-9_$-]+` and cannot be `__proto__`, `constructor`, or `prototype`. Keys cannot be a prefix of other keys at a segment boundary. `text` is verbatim display text. `template` recognizes named `{{ name }}` slots; names match `[A-Za-z0-9_]+`. Translations may reorder or repeat a slot and must retain the set of names. Render static fragments as text. Rich slots refer to caller-supplied UI elements; the bundle supplies no markup or executable behavior. `local` marks an app-owned function and is never published. Its implementation can change independently of the catalog.

An optional `context` string on a `text`, `template` or `icu` entry explains where it appears or what its arguments mean. Write up to 500 characters in the source language. Reviewers and the translation model see the note. It is part of the private catalog digest, but is omitted from the entry used for translation memory and never appears in public bundles.

For a plain JSON dictionary in Git, put notes next to it in a separate file. For example, `en.context.json` beside `en.json` can contain `{"demo.owner": "The name belongs to the owner of the file."}`. Use the full dotted key even for a nested dictionary.

### ICU functions

`icu` entries are strings in a portable subset of ICU MessageFormat 1. `args` declares named `string` or `number` values and their positional order for the default adapter. A non-positional application can supply its own mapping. The bundle stores only the translated pattern. Clients format using the locale of the bundle that provided the pattern.

The subset supports plain arguments, string `select`, cardinal `plural`, `selectordinal`, and `#`. Every selector needs `other`. A translation preserves the argument names and selector types, explicit string choices and exact integer plural matches, but can use different language-specific plural categories. Standard ICU apostrophe escaping applies. Markup, date and number styles, custom formatters and plural offsets are unsupported. App-specific formatting and rendering stay in the application. Invalid data, missing arguments or a failed formatting call fall back to the app's original function.


For translation memory, the server hashes `{key, sourceLocale, entry}`. Identical entries across revisions share their translation. Changed text or slots receive a different signature. Clients use exact catalog matching. An import publishes the new catalog with the approved or live translations of every entry that did not change, on the project's default channel. It publishes nothing for changed and newly added keys, which fall back to the shipped source. For another channel, the publishing request can name a previous catalog to inherit from. The server then carries forward only messages already published for the same project, channel and locale. Current approved translations take precedence. What is live for a catalog stays live until it is replaced or taken back.

An import makes its catalog the project's latest, which is the one people see and edit. With `"branch": true` it does not: the catalog gets its own release, and its translations count elsewhere only for texts that the app's main version never had. When a catalog that already has translations is imported again, as a branch's next commit or after the merge, it takes over newer corrections from the main version.

## Public release and bundle

```
GET /v1/projects/{project}/channels/{channel}/catalogs/{catalog}/release.json
GET /v1/projects/{project}/channels/{channel}/catalogs/{catalog}/locales/{locale}/{bundle}.json
```

```json
{"v":1,"catalog":"<catalog digest>","bundles":{"de-AT":"<bundle digest>"}}
```

```json
{"v":1,"catalog":"<catalog digest>","locale":"de-AT","messages":{"demo.owner":"{{ name }} ist verantwortlich"}}
```

A release pointer is mutable and returned only after something was published for the catalog. Each bundle is sparse and immutable. Publication applies approved entries for one locale and updates its release pointer in a transaction. Corrections generate a new bundle digest. Retain previous bundle URLs while deployments may still use them.

Both responses expose a strong `ETag` over the canonical bytes, return `304` for a matching `If-None-Match`, and allow anonymous cross-origin reads. The routes do not answer CORS preflights, so browser clients must send only CORS-safelisted headers and leave revalidation to the browser's HTTP cache instead of setting `If-None-Match` themselves. Release pointers cache for 60 seconds and must revalidate. Bundles cache for one year with `immutable`. A missing release or bundle returns `404`.

Clients fetch a release once per refresh, then overlay the requested locale's bundle over parent locales using RFC 4647 lookup. Fallback is per key, from the most specific compatible translation to a parent translation, then to the bundled source. Clients should ignore unknown keys and incompatible values. A temporary fetch or validation failure can use the last verified bundle for the same project, channel, catalog and locale. A successful release response with no entry for that locale has no published translations to apply. Apps can render their source before fetching anything.

## Bundled translations

```
POST /v1/projects/{project}/channels/{channel}/snapshot
```

A build sends `{"catalog": <its v1 catalog>}` and gets the published translations to ship, without credentials:

```json
{"v":1,"catalog":"<catalog digest>","bundles":{"de-AT":{"v":1,"catalog":"<catalog digest>","locale":"de-AT","messages":{"demo.owner":"{{ name }} ist verantwortlich"}}}}
```

If the channel has a release of that catalog and locale, the bundle is the published one, with the same digest. A build often comes before its catalog was imported. Then each entry gets what is live for the same source signature: in the latest catalog of the main version, or else in another catalog, a branch's last. The request stores nothing. Languages without messages and removed languages are left out, so `bundles` can be empty. The server returns `400` for an invalid catalog and `404` for a project without texts. A build that was told to bundle translations should fail when it cannot get them.

At run time, a bundled translation is the fallback for its whole locale: clients use the published bundle, or the last verified one while offline, then the bundled one, then the parent locale and the source. This also holds when the release is missing (`404`) or has no entry for the locale, because an app can be out before Schmäh knows its catalog. So removing a language, or taking back its only translation, does not reach apps that were built with it. Corrections and taking back single messages do. Clients ignore translations bundled for another catalog, and need not download a bundle whose digest they were built with.

A native app contains every language. A web build has each language as a separate file, and a browser loads only what it shows.

## Administration

Use `Authorization: Bearer <token>` with a user's API token (Account settings) or `$SCHMAEH_ADMIN_TOKEN`. An API token acts as its user, or only within `/api/projects/{project}/` of the projects it was made for; the admin token belongs to no user, so it has no account settings. API requests with bodies are JSON. [`shared/actions.ts`](../shared/actions.ts) lists every operation; in the `PUT` requests for connections, languages, maintenance and account settings, omitted fields keep their value. The catalog operations are:

| Method and route | Request |
| --- | --- |
| `POST /api/projects/{project}/catalogs` | `{gitCommit, catalog, branch?: boolean}`; returns `{catalog, entries, carried}` |
| `GET /api/projects/{project}/catalogs/{catalog}` | Read the source catalog |
| `POST /api/projects/{project}/texts/{locale}/push` | `{catalog, gitCommit, messages?, main?, dryRun?, replace?, allowMissing?}`; see [Publishing a version](#publishing-a-version) |
| `GET …/{catalog}/drafts/{locale}` | List current drafts and review state |
| `PUT …/{catalog}/drafts/{locale}` | `{messages: {key: translation}, reviewed: boolean}` |
| `POST …/{catalog}/generate/{locale}` | `{keys: ["demo.title"]}`; reuses existing work or requests new drafts |
| `POST …/{catalog}/publish/{locale}` | `{channel: "stable", inheritFrom?: "<previous catalog digest>"}`; snapshots reviewed entries and can inherit unchanged published translations |

Publication returns `{bundle, published, inherited}`. `bundle` is the digest, `published` is the total number of live messages, and `inherited` counts messages newly carried forward by that request. Publishing identical content keeps the digest unchanged. The server returns `409` if there is nothing to publish or if the requested previous catalog has no live release for that channel and locale.

The pilot can replace live translations. Taking back a change publishes a bundle without it, and taking back the only translation of a language removes that language's release. A bundle URL can't be revoked. Review is an explicit operator action and does not enforce separate reviewer and publisher roles. The admin token can write to all projects in an instance. Host the admin endpoints behind HTTPS and restrict access to trusted operators. Import and review data are private. The published messages are public, including prior immutable bundles.

### Publishing a version

`schmaeh texts push` takes the catalog of a branch or, with `main`, of the app's main version, and the translations of its new and changed texts. It imports the catalog, carries over what did not change, stores the new translations and publishes in one transaction. If a text has no translation, a translation is invalid or one is in conflict, it changes nothing and returns `409` with the keys. `dryRun` returns the same report without changing anything: the missing texts with their context, what they said before their source changed, the texts around them, and the voice and glossary of the language.

Translations from a push count as written by AI until a person has read them. A push does not replace a translation that a person wrote or read, nor one of a text that the main version has with the same source, unless `replace` names its key. Replacing the latter changes the main version as well, because a merge would otherwise bring back the old wording. `schmaeh jobs undo <project> <job>` takes back a push in every catalog that has its texts.

Before freezing this contract, run shared ICU and locale fixtures in Kotlin and Rust as well as JavaScript. The draft fixes the data model; cross-runtime gates must cover plural rules, exact matches, selection, apostrophe escaping, `#`, and reordered rich slots.
