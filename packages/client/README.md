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

## Published languages

`await client.availableLocales({ signal })` returns the sorted locales that have a published
bundle for this catalog, for example to fill a language picker together with your source locale.
It is `[]` when nothing is published (`404`). When the release cannot be fetched, it returns the
list from the last release seen with the same `storage`, or `[]` without one.

## Function messages

The Heller extractor emits portable ICU patterns for supported positional string and plural functions. From a committed Heller checkout, use the same Git ref for the import, catalog digest and function bindings:

```sh
bun run extract:heller --repo ../heller --ref HEAD --format digest
bun run extract:heller --repo ../heller --ref HEAD --format bindings
```

Bundle the bindings output privately with the application. Pass it to the SDK along with locale layers:

```ts
const translations = await client.loadLayers(locale, { signal });
const localized = overlayDictionary(english, translations, {
  functions: generatedFunctionBindings,
});
// Use localized in both the app and design-system dictionaries.
```

For an app-specific function, commit a JSON map of `{source, args}` specs and pass its repo-relative path via `--functions` with each extraction. For example, the file can describe a function whose first argument is an object:

```json
{
  "demo.files": {
    "source": "{count, plural, one {# file} other {# files}}",
    "args": [{"name": "count", "type": "number"}]
  }
}
```

Override that key's binding locally to adapt arguments without changing existing `t("demo.files", { count })` calls:

```ts
const functions = {
  ...generatedFunctionBindings,
  "demo.files": {
    entry: generatedFunctionBindings["demo.files"],
    project: ([input]) => ({ count: (input as { count: number }).count }),
  } satisfies FunctionBinding,
};
```

A binding can also provide `render(translated, args, fallback)` to construct a rich result using app-owned elements and logic. The original function handles offline or invalid data. Function source, projection and rendering code never travel over the delivery API.

The distribution includes the `schmaeh-extract-heller` command. Use
`--format runtime --working-tree` to generate a build's digest and function
bindings in one pass; export the private import from a committed tree with the
same function definitions. The app build and the import must use the same
extractor version. Pack the workspace locally with `bun pm pack` from
`packages/client`.
