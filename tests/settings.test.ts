import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { proxyBaseUrl, type ProxyOptions } from "../server/ai";
import { AccountSettings, effectiveAi, SecretBox } from "../server/settings";

const server: ProxyOptions = { baseUrl: "https://proxy.server.test/v1", apiKey: "server-key", model: "server-model" };

/** Just enough of Bun's SQL tag for user_settings: one SELECT by subject and one upsert. */
function fakeDb() {
  const rows = new Map<string, Record<string, string>>();
  const db = ((strings: TemplateStringsArray, ...values: string[]) => {
    const query = strings.join("?");
    if (query.includes("SELECT ui_locale")) {
      const row = rows.get(values[0]!);
      return Promise.resolve(row ? [row] : []);
    }
    if (query.includes("INSERT INTO user_settings")) {
      const [subject, ui_locale, ai_base_url, ai_api_key, ai_model] = values as [string, string, string, string, string];
      rows.set(subject, { ui_locale, ai_base_url, ai_api_key, ai_model });
      return Promise.resolve([]);
    }
    throw new Error(`Unexpected query: ${query}`);
  }) as unknown as SQL;
  return { db, rows };
}

const canonicalLocale = (tag: string) => (/^[a-z]{2}(-[A-Z]{2})?$/.test(tag) ? tag : undefined);

test("SecretBox round-trips, rejects tampering and other secrets, and needs a real secret", () => {
  const box = new SecretBox("a-long-enough-server-secret");
  const sealed = box.seal("sk-user-123");
  expect(sealed).not.toContain("sk-user-123");
  expect(box.seal("sk-user-123")).not.toBe(sealed); // fresh IV each time
  expect(box.open(sealed)).toBe("sk-user-123");
  expect(new SecretBox("another-long-server-secret").open(sealed)).toBeUndefined();
  const [v, iv, tag, data] = sealed.split(".");
  expect(box.open([v, iv, tag, data!.slice(0, -2) + "AA"].join("."))).toBeUndefined();
  expect(box.open("garbage")).toBeUndefined();

  expect(SecretBox.fromEnv({})).toBeUndefined();
  expect(SecretBox.fromEnv({ SCHMAEH_SECRETS_KEY: "short" })).toBeUndefined();
  const fromEnv = SecretBox.fromEnv({ SCHMAEH_SECRETS_KEY: "  a-long-enough-server-secret  " });
  expect(fromEnv?.open(sealed)).toBe("sk-user-123");
});

test("effectiveAi never sends the server key to a user URL and falls back per field", () => {
  expect(effectiveAi(server, { baseUrl: "", model: "" })).toEqual({ source: "server", options: server });
  expect(effectiveAi(server, { baseUrl: "", model: "mine" })).toEqual({ source: "server", options: { ...server, model: "mine" } });
  // A URL without a key is incomplete: keep using the server's proxy, not the server key on the user URL.
  expect(effectiveAi(server, { baseUrl: "https://mine.test/v1", model: "" })).toEqual({ source: "server", options: server });
  expect(effectiveAi(server, { baseUrl: "https://mine.test/v1", apiKey: "k", model: "" }))
    .toEqual({ source: "account", options: { baseUrl: "https://mine.test/v1", apiKey: "k", model: "server-model" } });
  expect(effectiveAi(undefined, { baseUrl: "https://mine.test/v1", apiKey: "k", model: "" })).toEqual({ source: "none" });
  expect(effectiveAi(undefined, { baseUrl: "", model: "mine" })).toEqual({ source: "none" });
});

test("proxyBaseUrl only allows loopback HTTP for the server's own proxy", () => {
  expect(proxyBaseUrl("https://ai.example.com", { allowLoopbackHttp: false })).toBe("https://ai.example.com/v1");
  expect(proxyBaseUrl("https://ai.example.com/v1/", { allowLoopbackHttp: false })).toBe("https://ai.example.com/v1");
  expect(() => proxyBaseUrl("http://127.0.0.1:8317", { allowLoopbackHttp: false })).toThrow();
  expect(proxyBaseUrl("http://127.0.0.1:8317", { allowLoopbackHttp: true })).toBe("http://127.0.0.1:8317/v1");
  expect(() => proxyBaseUrl("http://ai.example.com", { allowLoopbackHttp: true })).toThrow();
  expect(() => proxyBaseUrl("https://user:pw@ai.example.com", { allowLoopbackHttp: false })).toThrow();
  expect(() => proxyBaseUrl("https://ai.example.com/?q=1", { allowLoopbackHttp: false })).toThrow();
  expect(() => proxyBaseUrl("not a url", { allowLoopbackHttp: false })).toThrow("Enter a valid proxy URL");
});

test("account settings store an encrypted key, hide it, and build the user's translator", async () => {
  const { db, rows } = fakeDb();
  const calls: { url: string; auth: string | null; model: string }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, auth: new Headers(init.headers).get("Authorization"), model: body.model });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ "app.title": "Dateien" }) } }] });
  }) as unknown as typeof fetch;
  const account = new AccountSettings(db, server, new SecretBox("a-long-enough-server-secret"), fetcher);

  // Nothing saved: the server's connection.
  expect((await account.view("alice")).ai).toMatchObject({ source: "server", effectiveModel: "server-model", hasApiKey: false });

  await account.update("alice", { uiLocale: "de-AT", ai: { baseUrl: "https://alice.test", apiKey: "sk-alice-secret", model: "alice-model" } }, canonicalLocale);
  expect(rows.get("alice")!.ai_api_key).not.toContain("sk-alice-secret");
  const view = await account.view("alice");
  expect(view.uiLocale).toBe("de-AT");
  expect(view.ai).toMatchObject({ baseUrl: "https://alice.test/v1", hasApiKey: true, apiKeyHint: "…cret", source: "account", effectiveModel: "alice-model" });
  expect(JSON.stringify(view)).not.toContain("sk-alice-secret");

  const translate = await account.translatorFor("alice");
  await translate!("en", "de", [{ key: "app.title", source: "Files", format: "text", placeholders: [] }]);
  expect(calls.at(-1)).toEqual({ url: "https://alice.test/v1/chat/completions", auth: "Bearer sk-alice-secret", model: "alice-model" });

  // Other users and jobs without a user keep the server's connection.
  await (await account.translatorFor("bob"))!("en", "de", [{ key: "app.title", source: "Files", format: "text", placeholders: [] }]);
  await (await account.translatorFor(undefined))!("en", "de", [{ key: "app.title", source: "Files", format: "text", placeholders: [] }]);
  expect(calls.slice(-2).map(call => [call.url, call.auth, call.model])).toEqual([
    ["https://proxy.server.test/v1/chat/completions", "Bearer server-key", "server-model"],
    ["https://proxy.server.test/v1/chat/completions", "Bearer server-key", "server-model"],
  ]);

  // Changing only the model keeps the key; changing the URL drops it.
  await account.update("alice", { ai: { model: "alice-model-2" } }, canonicalLocale);
  expect((await account.view("alice")).ai).toMatchObject({ hasApiKey: true, effectiveModel: "alice-model-2" });
  await account.update("alice", { ai: { baseUrl: "https://elsewhere.test" } }, canonicalLocale);
  expect((await account.view("alice")).ai).toMatchObject({ baseUrl: "https://elsewhere.test/v1", hasApiKey: false, source: "server" });

  // Server defaults clear everything AI-related but keep the language.
  await account.update("alice", { ai: { baseUrl: "", apiKey: "", model: "" } }, canonicalLocale);
  expect(rows.get("alice")).toEqual({ ui_locale: "de-AT", ai_base_url: "", ai_api_key: "", ai_model: "" });

  await expect(account.update("alice", { uiLocale: "not a locale" }, canonicalLocale)).rejects.toThrow("BCP-47");
  await expect(account.update("alice", { ai: { baseUrl: "http://10.0.0.1" } }, canonicalLocale)).rejects.toThrow("HTTPS");

  // Without a secret, keys can't be stored, and a key sealed with another secret counts as missing.
  const noBox = new AccountSettings(db, server, undefined, fetcher);
  await expect(noBox.update("carol", { ai: { apiKey: "k" } }, canonicalLocale)).rejects.toThrow("SCHMAEH_SECRETS_KEY");
  await account.update("dave", { ai: { baseUrl: "https://dave.test", apiKey: "sk-dave" } }, canonicalLocale);
  const rotated = new AccountSettings(db, server, new SecretBox("a-rotated-server-secret-value"), fetcher);
  expect((await rotated.view("dave")).ai).toMatchObject({ hasApiKey: false, source: "server" });
});
