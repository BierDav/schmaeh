import { expect, test } from "bun:test";
import { flatten, resolveRichTemplate, resolveTemplate, template, translator } from "@solid-primitives/i18n";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, overlayDictionary, type BundledTranslations, type ClientOptions } from "../packages/client/src/index";
import { canonical, type Bundle } from "../packages/client/src/protocol";

const catalog = "a".repeat(64);
const digest = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

test("the SDK preserves Paperless t/tx, source functions and the design-system dictionary", () => {
  const source = {
    app: { title: "Bookkeeping", greeting: template<{ name: string }>("Hi {{ name }}!"), rows: (count: number) => `${count} rows` },
    ds: { help: template<{ link: unknown }>("See {{ link }} for help"), close: "Close" },
  };
  const translated = overlayDictionary(source, {
    "app.title": "Buchhaltung",
    "app.greeting": "Hallo {{ name }}!",
    "app.rows": "Never use remote text for a local function",
    "ds.help": "{{ link }} enthält Hilfe",
    "ds.close": "Missing a {{ name }}",
    "unknown.key": "Ignore this",
  });
  const t = translator(() => flatten(translated), resolveTemplate);
  const tx = translator(() => flatten({ ds: translated.ds }), resolveRichTemplate);
  expect(t("app.title")).toBe("Buchhaltung");
  expect(t("app.greeting", { name: "Ada" })).toBe("Hallo Ada!");
  expect(t("app.rows", 3)).toBe("3 rows");
  const link = { type: "link" };
  expect(tx("ds.help", { link })).toEqual(["", link, " enthält Hilfe"]);
  expect(translated.ds.close).toBe("Close");
  expect(source.app.title).toBe("Bookkeeping");
});

test("client uses exact catalog, layers locale parents and retains only verified bundles offline", async () => {
  const bundles = [
    { v: 1, catalog, locale: "de", messages: { "app.title": "Buchhaltung", "app.hello": "Guten Tag" } },
    { v: 1, catalog, locale: "de-AT", messages: { "app.hello": "Servus" } },
  ] satisfies Bundle[];
  const payload = new Map(bundles.map(bundle => [digest(canonical(bundle)), canonical(bundle)]));
  const revisions = Object.fromEntries(bundles.map(bundle => [bundle.locale, digest(canonical(bundle))]));
  const calls: string[] = [];
  let offline = false;
  let damaged = false;
  const mock = (async (url: URL) => {
    calls.push(url.pathname);
    if (offline) throw new TypeError("Offline");
    if (url.pathname.endsWith("release.json")) return Response.json({ v: 1, catalog, bundles: revisions });
    const id = url.pathname.split("/").pop()!.slice(0, -5);
    if (damaged) return Response.json({ ...bundles[1], messages: { "app.hello": "Unverified" } });
    return new Response(payload.get(id), { status: payload.has(id) ? 200 : 404 });
  }) as typeof fetch;
  const cache = new Map<string, string>();
  const config = {
    baseUrl: "https://example.test/subpath/", project: "pilot", channel: "stable", catalog, fetch: mock,
    storage: { getItem: (key: string) => cache.get(key) ?? null, setItem: (key: string, value: string) => cache.set(key, value) },
  };
  const client = createClient(config);
  expect(await client.load("de-AT-u-nu-latn")).toEqual({ "app.title": "Buchhaltung", "app.hello": "Servus" });
  expect(calls).toHaveLength(3);
  expect(calls[0]).toBe(`/subpath/v1/projects/pilot/channels/stable/catalogs/${catalog}/release.json`);
  offline = true;
  expect(await createClient(config).load("de-AT")).toEqual({ "app.title": "Buchhaltung", "app.hello": "Servus" });
  cache.clear();
  offline = false;
  damaged = true;
  expect(await createClient(config).load("de-AT")).toEqual({});
});

test("availableLocales lists published locales, survives offline reloads and empties on 404", async () => {
  const revision = "b".repeat(64);
  let mode: "online" | "offline" | "missing" | "broken" = "online";
  const mock = (async (_url: URL) => {
    if (mode === "offline") throw new TypeError("Offline");
    if (mode === "missing") return new Response("", { status: 404 });
    if (mode === "broken") return new Response("", { status: 500 });
    return Response.json({ v: 1, catalog, bundles: { fr: revision, de: revision, it: "not-a-digest" } });
  }) as typeof fetch;
  const cache = new Map<string, string>();
  const config = {
    baseUrl: "https://example.test/", project: "pilot", channel: "stable", catalog, fetch: mock,
    storage: { getItem: (key: string) => cache.get(key) ?? null, setItem: (key: string, value: string) => cache.set(key, value) },
  };
  expect(await createClient(config).availableLocales()).toEqual(["de", "fr"]);
  mode = "offline";
  expect(await createClient(config).availableLocales()).toEqual(["de", "fr"]);
  mode = "broken";
  expect(await createClient(config).availableLocales()).toEqual(["de", "fr"]);
  expect(await createClient({ ...config, storage: undefined }).availableLocales()).toEqual([]);
  mode = "missing";
  expect(await createClient(config).availableLocales()).toEqual([]);
  mode = "offline";
  expect(await createClient(config).availableLocales()).toEqual([]);
});

test("positional ICU functions keep t call sites and select the bundle locale's plural rules", () => {
  const source = {
    app: {
      files: (count: number) => `${count} files`,
      range: (count: number) => `${count} approved`,
    },
  };
  const functions = {
    "app.files": { kind: "icu", source: "{count, plural, one {# file} other {# files}}", args: [{ name: "count", type: "number" }] },
    "app.range": { kind: "icu", source: "{count, plural, =0 {None} one {# approved} other {# approved}}", args: [{ name: "count", type: "number" }] },
  } as const;
  const dictionary = overlayDictionary(source, [{
    locale: "pl",
    messages: {
      "app.files": "{count, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}",
      "app.range": "{count, plural, one {# zaakceptowany} other {# zaakceptowanych}}",
    },
  }, {
    locale: "pl-PL",
    messages: { "app.files": "{unknown, plural, one {Incorrect} other {Wrong}}" },
  }], { functions });
  const t = translator(() => flatten(dictionary), resolveTemplate);
  expect(t("app.files", 1)).toBe("1 plik");
  expect(t("app.files", 2)).toBe("2 pliki");
  expect(t("app.files", 5)).toBe("5 plików");
  expect(t("app.range", 0)).toBe("0 approved");
});

test("explicit function binding adapts object arguments and keeps a local rich result type", () => {
  const link = { kind: "link", href: "/help" };
  const source = { app: { details: (options: { label?: string }) => [options.label ?? "Default", link] } };
  const dictionary = overlayDictionary(source, [{
    locale: "de",
    messages: { "app.details": "Informationen: {label}" },
  }], { functions: {
    "app.details": {
      entry: { kind: "icu", source: "Details: {label}", args: [{ name: "label", type: "string" }] },
      project: ([raw]) => ({ label: (raw as { label?: string }).label ?? "Standard" }),
      render: (translated, _args, fallback) => [translated, (fallback() as (string | typeof link)[])[1]],
    },
  } });
  const t = translator(() => flatten(dictionary), resolveTemplate);
  expect(t("app.details", { label: "Ada" })).toEqual(["Informationen: Ada", link]);
  expect(t("app.details", {})).toEqual(["Informationen: Standard", link]);
});

test("schmaeh-bundle puts each language into the build as its own module, and the client falls back to it", async () => {
  const source = { v: 1, sourceLocale: "en", entries: { "app.title": { kind: "text", source: "Bookkeeping" } } };
  const id = digest(canonical(source));
  const bundle = (locale: string, title: string): Bundle => ({ v: 1, catalog: id, locale, messages: { "app.title": title } });
  const built = { de: bundle("de", "Buchhaltung"), fr: bundle("fr", "Comptabilité") };
  let sent: unknown;
  const server = Bun.serve({ port: 0, async fetch(request) {
    if (new URL(request.url).pathname !== "/v1/projects/pilot/channels/stable/snapshot") return Response.json({ error: "No such project" }, { status: 404 });
    sent = await request.json();
    return Response.json({ v: 1, catalog: id, bundles: built });
  } });
  const dir = await mkdtemp(join(tmpdir(), "schmaeh-bundle-"));
  try {
    const out = join(dir, "translations");
    const run = async (...args: string[]) => {
      const child = Bun.spawn([process.execPath, "scripts/bundle-translations.ts", "--out", out, ...args], { stdin: new Blob([JSON.stringify({ catalog: source })]), stderr: "pipe", stdout: "ignore" });
      return { code: await child.exited, err: await new Response(child.stderr).text() };
    };
    const from = (project: string) => ["--url", server.url.href, "--project", project, "--catalog", "-"];
    expect((await run(...from("unknown"))).err).toContain("No such project");
    expect(await run(...from("pilot"))).toEqual({ code: 0, err: "" });
    expect(sent).toEqual({ catalog: source });
    const { bundled } = await import(join(out, "index.js")) as { bundled: BundledTranslations };
    expect(Object.keys(bundled.locales)).toEqual(["de", "fr"]);

    const loaded: string[] = [];
    const watched: BundledTranslations = { ...bundled, locales: Object.fromEntries(Object.entries(bundled.locales).map(([locale, item]) =>
      [locale, { ...item, load: () => { loaded.push(locale); return item.load(); } }])) };
    const fresh = bundle("de", "Buchführung");
    let release: Record<string, string> | "offline" | "missing" = "offline";
    const fetched: string[] = [];
    const mock = (async (url: URL) => {
      if (release === "offline") throw new TypeError("Offline");
      if (release === "missing") return new Response("", { status: 404 });
      if (url.pathname.endsWith("release.json")) return Response.json({ v: 1, catalog: id, bundles: release });
      fetched.push(url.pathname);
      return Response.json(fresh);
    }) as typeof fetch;
    const cache = new Map<string, string>();
    const start = (options: Partial<ClientOptions> = {}) => createClient({
      baseUrl: "https://example.test/", project: "pilot", channel: "stable", catalog: id, fetch: mock, bundled: watched,
      storage: { getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value) }, ...options,
    });
    const title = async (client = start()) => (await client.load("de-AT"))["app.title"];

    // Nothing but the language in use is loaded, also when Schmäh does not know this build yet or has no such language.
    expect(await title()).toBe("Buchhaltung");
    release = "missing";
    expect(await title()).toBe("Buchhaltung");
    release = { it: "a".repeat(64) };
    expect(await title()).toBe("Buchhaltung");
    expect(await start().availableLocales()).toEqual(["de", "fr", "it"]);
    expect(new Set(loaded)).toEqual(new Set(["de"]));
    // What is in the build is not downloaded again; what was published since then is, and stays offline.
    release = { de: digest(canonical(built.de)) };
    expect([await title(), fetched]).toEqual(["Buchhaltung", []]);
    release = { de: digest(canonical(fresh)) };
    expect([await title(), fetched.length]).toEqual(["Buchführung", 1]);
    release = "offline";
    expect(await title()).toBe("Buchführung");
    expect((await start().loadLocalLayers("de")).map(layer => layer.messages["app.title"])).toEqual(["Buchführung"]);
    // A newer build that has the current texts is not held back by that download.
    release = { de: digest(canonical(built.de)) };
    expect(await title()).toBe("Buchhaltung");
    release = "offline";
    expect(await title()).toBe("Buchhaltung");
    // Translations of other texts are not used.
    expect(await title(start({ bundled: { ...watched, catalog } }))).toBeUndefined();

    expect((await run("--empty")).code).toBe(0);
    expect((await readdir(out)).sort()).toEqual(["index.d.ts", "index.js"]);
  } finally {
    server.stop(true);
    await rm(dir, { recursive: true });
  }
});
