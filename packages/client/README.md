# @schmaeh/client

Fetch a published Schmaeh translation bundle and overlay it on your existing
source dictionary. The package is ESM and uses standard Fetch and Web Crypto
APIs. Browsers must run it in a secure context (HTTPS or loopback).

```ts
import { createClient, overlayDictionary } from "@schmaeh/client";
import { flatten, resolveRichTemplate, resolveTemplate, translator } from "@solid-primitives/i18n";

const client = createClient({
  baseUrl: "https://translations.example",
  project: "heller",
  channel: "stable",
  catalog: sourceCatalogDigest, // generated at build time
});

const localized = overlayDictionary(english, await client.load("de-AT"));
const dict = flatten(localized);
const t = translator(() => dict, resolveTemplate);
const tx = translator(() => dict, resolveRichTemplate);
```

A Solid app can store the localized dictionary in a signal. On a locale change,
render the shipped dictionary immediately and abort the old fetch; apply the
new overlay when it arrives. Pass the merged design-system subtree to Heller's
`provideLanguage(locale, { ds: localized.ds })` and keep the existing shared
locale signal. Existing `t`, `tx`, source function calls and key types still
work. Missing entries use the original bundled dictionary. An optional
`storage` argument supports previously verified bundles across reloads.

Pack this workspace with `bun pm pack` from `packages/client`. The package is
not yet published to npm.
