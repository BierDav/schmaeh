# Draft delivery protocol v1

The application ships its source dictionary and the digest of the source catalog built from the same Git commit. If there is no published translation for that catalog, the application runs with its bundled source. A translation correction can ship without rebuilding the application. Older app versions keep their own release pointers and bundles.

All hashes below are lowercase SHA-256 hex of the UTF-8 bytes of [RFC 8785 canonical JSON](https://www.rfc-editor.org/rfc/rfc8785). Git commits record provenance and are excluded from content hashes. Projects and channels are 1–64 lowercase letters, digits or hyphens, starting and ending with a letter or digit. Locales are canonical BCP 47 base tags without extensions or private use.

## Private catalog

```json
{
  "v": 1,
  "sourceLocale": "en",
  "entries": {
    "demo.title": {"kind": "text", "source": "Files"},
    "demo.owner": {"kind": "template", "source": "Owned by {{ name }}"},
    "demo.count": {"kind": "local"}
  }
}
```

A dotted key names a leaf; each segment matches `[A-Za-z0-9_$-]+` and cannot be `__proto__`, `constructor`, or `prototype`. Keys cannot be a prefix of other keys at a segment boundary. `text` is verbatim display text. `template` recognizes named `{{ name }}` slots; names match `[A-Za-z0-9_]+`. Translations may reorder or repeat a slot and must retain the set of names. Render static fragments as text. Rich slots refer to caller-supplied UI elements; the bundle supplies no markup or executable behavior. `local` marks an app-owned function and is never published. Its implementation can change independently of the catalog.

For translation memory, the server hashes `{key, sourceLocale, entry}`. Identical entries across revisions can reuse reviewed text as a new draft. Changed text or slots receive a different signature. Clients in this draft use exact catalog matching; cross-catalog reuse is a publication-side operation.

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

A release pointer is mutable and returned only after an explicit publication. Each bundle is sparse and immutable. Publication snapshots the approved entries for one locale and updates its release pointer in a transaction. Corrections generate a new bundle digest. Retain previous bundle URLs while deployments may still use them.

Both responses expose a strong `ETag` over the canonical bytes, return `304` for a matching `If-None-Match`, and allow anonymous cross-origin reads. Release pointers cache for 60 seconds and must revalidate. Bundles cache for one year with `immutable`. A missing release or bundle returns `404`.

Clients fetch a release once per refresh, then overlay the requested locale's bundle over parent locales using RFC 4647 lookup. Fallback is per key, from the most specific compatible translation to a parent translation, then to the bundled source. Clients should ignore unknown keys and incompatible values. A temporary fetch or validation failure can use the last verified bundle for the same project, channel, catalog and locale. A successful release response with no entry for that locale has no translations to apply. Apps can render their source before fetching anything.

## Administration

Use `Authorization: Bearer $SCHMAEH_ADMIN_TOKEN`. API requests with bodies are JSON.

| Method and route | Request |
| --- | --- |
| `POST /api/projects/{project}/catalogs` | `{gitCommit, catalog}` |
| `GET /api/projects/{project}/catalogs/{catalog}` | Read the source catalog |
| `GET …/{catalog}/drafts/{locale}` | List current drafts and review state |
| `PUT …/{catalog}/drafts/{locale}` | `{messages: {key: translation}, reviewed: boolean}` |
| `POST …/{catalog}/generate/{locale}` | `{keys: ["demo.title"]}`; reuses existing work or requests new drafts |
| `POST …/{catalog}/publish/{locale}` | `{channel: "stable"}`; snapshots reviewed entries |

The admin token can write to all projects in an instance. Host the admin endpoints behind HTTPS and restrict access to trusted operators. Import and review data are private. The published messages are public, including prior immutable bundles.

Before calling this contract stable, define and test a portable ICU MessageFormat profile with shared fixtures across JavaScript, Kotlin, and Rust. Migrated positional calls need an explicit local mapping to named ICU arguments. Common fixtures should cover plural categories, exact matches, select, apostrophe escaping, `#`, and reordered rich slots. Arbitrary Heller functions can continue to fall back to the app without migration.
