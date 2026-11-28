import { expect, test } from "bun:test";
import { flatten, resolveRichTemplate, resolveTemplate, template, translator } from "@solid-primitives/i18n";
import { createClient, overlayDictionary } from "../packages/client/src/index";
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
