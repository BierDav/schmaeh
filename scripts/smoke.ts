import assert from "node:assert/strict";
import { SQL } from "bun";
import { createClient } from "../packages/client/src/index";
import { createApi } from "../server/api";
import { makeTranslator } from "../server/ai";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required; use a disposable database");
const db = new SQL(Bun.env.DATABASE_URL);
const project = "smoke-" + crypto.randomUUID().slice(0, 12);
const token = crypto.randomUUID();
let calls = 0;
const tokenForInference = "test-inference-key";
const translate = makeTranslator({ baseUrl: "https://proxy.example/v1", apiKey: tokenForInference, model: "test-model" },
  (async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, "https://proxy.example/v1/chat/completions");
    assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${tokenForInference}`);
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "test-model");
    const input = JSON.parse(body.messages[1].content);
    assert.deepEqual(input.entries.map((entry: { key: string }) => entry.key), ["app.greet", "app.draft", "app.files"]);
    assert.equal(input.targetLocale, "de-AT");
    assert.equal(input.entries[2].format, "icu");
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      "app.greet": "Servus {{ person }}",
      "app.draft": "Hallo",
      "app.files": "{count, plural, one {# Datei} other {# Dateien}}",
      "extra.key": "Ignore",
    }) } }] });
  }) as typeof fetch,
);
const api = createApi(db, token, { translatorFor: async () => translate });
const origin = "http://localhost";
async function request(path: string, method = "GET", value?: unknown, authenticated = true) {
  return api(new Request(origin + path, {
    method, headers: { "Content-Type": "application/json", ...(authenticated ? { Authorization: `Bearer ${token}` } : {}) },
    body: value === undefined ? undefined : JSON.stringify(value),
  }), path);
}

async function expectStatus(response: Response, status: number) {
  assert.equal(response.status, status, await response.clone().text());
  return response;
}

try {
  const source = {
    v: 1, sourceLocale: "en", entries: {
      "app.greet": { kind: "template", source: "Hello {{ person }}" },
      "app.draft": { kind: "text", source: "Hi" },
      "app.count": { kind: "local" },
      "app.files": { kind: "icu", source: "{count, plural, one {# file} other {# files}}", args: [{ name: "count", type: "number" }] },
    },
  };
  const catalogs = `/api/projects/${project}/catalogs`;
  const input = { gitCommit: "a".repeat(40), catalog: source };
  await expectStatus(await request(catalogs, "POST", input, false), 401);
  const { catalog } = await (await expectStatus(await request(catalogs, "POST", input), 201)).json();
  const path = `${catalogs}/${catalog}`;
  const release = `/v1/projects/${project}/channels/stable/catalogs/${catalog}`;
  const publish = `${path}/publish/de-AT`;
  await expectStatus(await request(release + "/release.json", "GET", undefined, false), 404);
  const translated = await (await expectStatus(await request(`${path}/generate/de-AT`, "POST", { keys: ["app.greet", "app.draft", "app.files"] }), 200)).json();
  assert.equal(translated.saved.length, 3);
  assert.equal(calls, 1);
  await expectStatus(await request(publish, "POST", { channel: "stable" }), 409);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.greet": "Ungültig" }, reviewed: true }), 400);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.greet": "Servus {{ person }}" }, reviewed: true }), 200);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.files": "No plural" }, reviewed: true }), 400);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.files": "{count, plural, one {# Datei} other {# Dateien}}" }, reviewed: true }), 200);
  const first = await (await expectStatus(await request(publish, "POST", { channel: "stable" }), 201)).json();
  const initialBundle = `${release}/locales/de-AT/${first.bundle}.json`;
  const firstResponse = await expectStatus(await request(initialBundle, "GET", undefined, false), 200);
  assert.deepEqual((await firstResponse.json()).messages, { "app.greet": "Servus {{ person }}", "app.files": "{count, plural, one {# Datei} other {# Dateien}}" });
  assert.equal(firstResponse.headers.get("ETag"), `"${first.bundle}"`);
  const notModified = await api(new Request(origin + initialBundle, { headers: { "If-None-Match": `W/"${first.bundle}"` } }), initialBundle);
  assert.equal(notModified.status, 304);
  const revised = { ...source, entries: { ...source.entries, "app.new": { kind: "text", source: "New" } } };
  const next = await (await expectStatus(await request(catalogs, "POST", { ...input, catalog: revised }), 201)).json();
  assert.notEqual(next.catalog, catalog);
  const reused = await (await expectStatus(await request(`${catalogs}/${next.catalog}/generate/de-AT`, "POST", { keys: ["app.greet"] }), 200)).json();
  assert.equal(reused.reused, 1);
  assert.equal(calls, 1);
  const inherited = await (await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", {
    channel: "stable", inheritFrom: catalog,
  }), 201)).json();
  assert.equal(inherited.inherited, 2);
  const kept = await (await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", { channel: "stable" }), 201)).json();
  assert.equal(kept.bundle, inherited.bundle);
  await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", { channel: "preview" }), 409);
  await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", {
    channel: "preview", inheritFrom: catalog,
  }), 409);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.greet": "Grüß dich {{ person }}" }, reviewed: true }), 200);
  const second = await (await expectStatus(await request(publish, "POST", { channel: "stable" }), 201)).json();
  assert.notEqual(second.bundle, first.bundle);
  await expectStatus(await request(initialBundle, "GET", undefined, false), 200);
  const client = createClient({ baseUrl: origin, project, channel: "stable", catalog, fetch: ((url: URL) => request(url.pathname, "GET", undefined, false)) as typeof fetch });
  assert.deepEqual({ ...await client.load("de-AT") }, { "app.greet": "Grüß dich {{ person }}", "app.files": "{count, plural, one {# Datei} other {# Dateien}}" });
  console.log("PostgreSQL smoke passed: import, AI/reuse, review, immutable publication, ETag and SDK delivery.");
} finally {
  await db.begin(async tx => {
    for (const table of ["releases", "bundles", "drafts", "catalog_commits", "catalogs"]) {
      await tx`DELETE FROM ${tx(table)} WHERE project = ${project}`;
    }
  });
  await db.close();
}
