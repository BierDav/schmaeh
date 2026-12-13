import { expect, test } from "bun:test";
import { readCatalog, sha } from "../server/api";
import { createClient } from "../packages/client/src/index";
import { localizedFunction, type IcuArgument } from "../packages/client/src/icu";
import { canonical, compatible, type Entry } from "../packages/client/src/protocol";

type IcuFormatCase = {
  name: string;
  locale: string;
  pattern: string;
  args: Record<string, string | number>;
  expected: string;
  /** Host Intl output this case relies on; skipped in JS where it differs. */
  hostNumber?: { value: number; expected: string };
};

type CompatibleCase = {
  name: string;
  entry: Entry;
  candidate: string;
  expected: boolean;
};

type LocaleCase = {
  input: string;
  chain: string[];
};

// The Kotlin Gradle plugin converts catalog/strings.xml into this catalog and must produce the same digest.
test("Kotlin catalog fixture is accepted by the server and has the expected digest", async () => {
  const catalog = readCatalog(await Bun.file(`${import.meta.dir}/fixtures/catalog/catalog.json`).json());
  expect(catalog).toBeDefined();
  const digest = sha(canonical(catalog));
  expect(digest).toBe((await Bun.file(`${import.meta.dir}/fixtures/catalog/catalog.sha256`).text()).trim());
});

test("shared ICU formatting and compatibility fixtures pass in JS", async () => {
  const fixtures = await Bun.file(`${import.meta.dir}/fixtures/icu.json`).json() as {
    format: IcuFormatCase[];
    compatible: CompatibleCase[];
  };
  for (const item of fixtures.format) {
    // The JS client formats `#` with the host's Intl data. Cases that need CLDR's grouping are
    // skipped where the host differs (Apple's ICU groups de-AT with "." instead of U+00A0).
    if (item.hostNumber && new Intl.NumberFormat(item.locale).format(item.hostNumber.value) !== item.hostNumber.expected) {
      console.warn(`Skipping "${item.name}": this host's Intl number data differs from CLDR`);
      continue;
    }
    const args: IcuArgument[] = Object.entries(item.args).map(([name, value]) => ({
      name,
      type: typeof value === "number" ? "number" : "string",
    }));
    const fn = localizedFunction(
      { entry: { kind: "icu", source: item.pattern, args }, project: () => item.args },
      item.pattern,
      item.locale,
      () => { throw new Error(`Fallback invoked for ${item.name}`); },
    );
    expect(fn, item.name).toBeDefined();
    expect(fn!(), item.name).toBe(item.expected);
  }
  for (const item of fixtures.compatible) {
    expect(compatible(item.entry, item.candidate), item.name).toBe(item.expected);
  }
});

test("shared locale fallback chain fixtures pass in JS", async () => {
  const fixtures = await Bun.file(`${import.meta.dir}/fixtures/locales.json`).json() as LocaleCase[];
  const catalog = "a".repeat(64);
  for (const item of fixtures) {
    const client = createClient({
      baseUrl: "https://example.test",
      project: "pilot",
      channel: "stable",
      catalog,
      fetch: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
    });
    const layers = await client.loadLayers(item.input);
    expect(layers.map(layer => layer.locale), item.input).toEqual(item.chain);
  }
});
