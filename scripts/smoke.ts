import assert from "node:assert/strict";
import { latestCatalogId, loadCatalog, writeTexts } from "../server/texts";
import { SQL } from "bun";
import { createClient } from "../packages/client/src/index";
import { canonical } from "../packages/client/src/protocol";
import { main as cli } from "../cli/schmaeh";
import { createApi } from "../server/api";
import { getFederatedAccessToken, latestSession, maintainLogins, oauthConfig } from "../server/auth";
import { runProjectMaintenance, syncSelfCatalog } from "../server/maintenance";
import { AccountSettings } from "../server/settings";
import { createHash, createHmac } from "node:crypto";
import { makeTranslator } from "../server/ai";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required; use a disposable database");
const db = new SQL(Bun.env.DATABASE_URL);
const project = "smoke-" + crypto.randomUUID().slice(0, 12);
const subject = `${project}-user`;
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
  }), path.split("?")[0]!);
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
  assert.deepEqual((await firstResponse.json()).messages, { "app.greet": "Servus {{ person }}", "app.draft": "Hallo", "app.files": "{count, plural, one {# Datei} other {# Dateien}}" });
  assert.equal(firstResponse.headers.get("ETag"), `"${first.bundle}"`);
  const notModified = await api(new Request(origin + initialBundle, { headers: { "If-None-Match": `W/"${first.bundle}"` } }), initialBundle);
  assert.equal(notModified.status, 304);
  const revised = { ...source, entries: { ...source.entries, "app.new": { kind: "text", source: "New" } } };
  const next = await (await expectStatus(await request(catalogs, "POST", { ...input, catalog: revised }), 201)).json();
  assert.notEqual(next.catalog, catalog);
  const reused = await (await expectStatus(await request(`${catalogs}/${next.catalog}/generate/de-AT`, "POST", { keys: ["app.greet"] }), 200)).json();
  // The import has carried it over already.
  assert.deepEqual([reused.saved, reused.skipped], [[], ["app.greet"]]);
  assert.equal(calls, 1);
  const inherited = await (await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", {
    channel: "stable", inheritFrom: catalog,
  }), 201)).json();
  assert.deepEqual([inherited.published, inherited.inherited], [3, 0]);
  const kept = await (await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", { channel: "stable" }), 201)).json();
  assert.equal(kept.bundle, inherited.bundle);
  // Presets: those Schmäh comes with stay, one's own can be changed, and examples are only kept while they are true.
  {
    const presets = async (ui = "en") => (await (await expectStatus(await request(`/api/presets?in=${ui}`), 200)).json()).presets as Record<string, any>[];
    const before = await presets();
    assert.ok(before.length > 150 && before.every(preset => preset.samples.length === 4));
    assert.deepEqual([before.find(preset => preset.id === "viennese")!.name, (await presets("de-AT")).find(preset => preset.id === "viennese")!.name], ["Viennese", "Wienerisch"]);
    await expectStatus(await request("/api/presets", "GET", undefined, false), 401);
    await expectStatus(await request("/api/presets", "POST", { name: "Oma" }), 400);
    await expectStatus(await request("/api/presets", "POST", { name: "Oma", locale: "not a tag" }), 400);
    await expectStatus(await request("/api/presets", "POST", { name: "Oma", locale: "de-AT-x-oma", samples: ["only one"] }), 400);
    const samples = ["Servus, Anna!", "Dei Korb is no leer.", "Speichern", "Des war nix."];
    const { preset } = await (await expectStatus(await request("/api/presets", "POST", { name: " Oma ", locale: "de-at-x-oma", instructions: "Say du.", glossary: { basket: "Korb", " ": "x" }, samples }), 201)).json();
    assert.deepEqual([preset.name, preset.locale, preset.glossary, preset.samples, preset.own], ["Oma", "de-AT-x-oma", { basket: "Korb" }, samples, true]);
    const change = async (value: unknown, id = preset.id, status = 200) => (await (await expectStatus(await request(`/api/presets/${id}`, "PUT", value), status)).json()).preset;
    assert.deepEqual((await change({ name: "Omi" })).samples, samples);
    const changed = await change({ instructions: "Say Sie." });
    assert.deepEqual([changed.name, changed.glossary, changed.samples], ["Omi", { basket: "Korb" }, []]);
    assert.ok(preset.revision && preset.revision !== changed.revision);
    await change({ samples, ifRevision: preset.revision }, preset.id, 409);
    assert.deepEqual((await change({ samples, ifRevision: changed.revision })).samples, samples);
    assert.equal((await presets())[0]!.id, preset.id);
    await change({ name: "Mine" }, "viennese", 404);
    await expectStatus(await request("/api/presets/viennese", "DELETE"), 404);
    await expectStatus(await request(`/api/presets/${preset.id}`, "DELETE"), 200);
    await expectStatus(await request(`/api/presets/${preset.id}`, "DELETE"), 404);
    assert.equal((await presets()).length, before.length);
    let heard: any;
    const presetApi = createApi(db, token, { translatorFor: async () => async (_source, locale, entries, context) => { heard = { locale, context }; return Object.fromEntries(entries.map((entry, i) => [entry.key, samples[i]])); } });
    const tried = await presetApi(new Request(`${origin}/api/presets/try`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ name: "Oma", locale: "de-AT-x-oma", instructions: "Say du." }) }), "/api/presets/try");
    assert.deepEqual([await tried.json(), heard.locale, heard.context.instructions], [{ samples }, "de-AT-x-oma", "Say du."]);
    assert.equal((await presets()).length, before.length);
  }

  // A build ships what is published for its texts, also when it comes before its catalog. It never sees texts that are not live.
  {
    const snapshot = async (value: unknown, channel = "stable", of = project, status = 200) =>
      (await (await expectStatus(await request(`/v1/projects/${of}/channels/${channel}/snapshot`, "POST", { catalog: value }, false), status)).json());
    const known = await snapshot(revised);
    assert.equal(known.catalog, next.catalog);
    assert.equal(createHash("sha256").update(canonical(known.bundles["de-AT"])).digest("hex"), inherited.bundle);
    const { "app.draft": _, ...others } = revised.entries;
    const early = await snapshot({ ...revised, entries: { ...others, "app.greet": { kind: "template", source: "Welcome {{ person }}" }, "app.later": { kind: "text", source: "Later" } } });
    assert.deepEqual(early.bundles["de-AT"].messages, { "app.files": "{count, plural, one {# Datei} other {# Dateien}}" });
    assert.equal(early.bundles["de-AT"].catalog, early.catalog);
    assert.equal((await request(`${catalogs}/${early.catalog}`)).status, 404);
    assert.deepEqual((await snapshot(revised, "preview")).bundles, {});
    await snapshot(revised, "stable", `${project}-unknown`, 404);
    await snapshot({ v: 1 }, "stable", project, 400);
  }

  await expectStatus(await request(`${catalogs}/${next.catalog}/publish/fr`, "POST", { channel: "preview" }), 409);
  await expectStatus(await request(`${catalogs}/${next.catalog}/publish/de-AT`, "POST", {
    channel: "preview", inheritFrom: catalog,
  }), 409);
  await expectStatus(await request(`${path}/drafts/de-AT`, "PUT", { messages: { "app.greet": "Grüß dich {{ person }}" }, reviewed: true }), 200);
  const second = await (await expectStatus(await request(publish, "POST", { channel: "stable" }), 201)).json();
  assert.notEqual(second.bundle, first.bundle);
  await expectStatus(await request(initialBundle, "GET", undefined, false), 200);
  const client = createClient({ baseUrl: origin, project, channel: "stable", catalog, fetch: ((url: URL) => request(url.pathname, "GET", undefined, false)) as typeof fetch });
  assert.deepEqual({ ...await client.load("de-AT") }, { "app.greet": "Grüß dich {{ person }}", "app.draft": "Hallo", "app.files": "{count, plural, one {# Datei} other {# Dateien}}" });

  // API tokens and the CLI, as a signed-in user.
  const auth = oauthConfig({ OAUTH_ISSUER: "https://id.example", OAUTH_CLIENT_ID: "smoke", OAUTH_SESSION_SECRET: "smoke-session-secret" })!;
  const account = new AccountSettings(db, undefined, undefined);
  const userApi = createApi(db, token, account, auth, account);
  const user = { sub: subject, name: "Smoke", provider: "oidc", linkedAccounts: {} };
  await db`INSERT INTO sessions (id, subject, provider, profile, expires_at)
    VALUES (${subject}, ${subject}, 'oidc', ${JSON.stringify(user)}::text::jsonb, now() + interval '1 hour')`;
  const cookie = `schmaeh_session=${subject}.${createHmac("sha256", auth.sessionSecret).update(subject).digest("base64url")}`;
  const createToken = (headers: Record<string, string>, body: unknown) => userApi(new Request(origin + "/api/account/tokens", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  }), "/api/account/tokens");
  await expectStatus(await createToken({}, { name: "agent" }), 401);
  await expectStatus(await createToken({ Authorization: `Bearer ${token}` }, { name: "agent" }), 403);
  await expectStatus(await createToken({ Cookie: cookie }, { name: "" }), 400);
  await expectStatus(await createToken({ Cookie: cookie }, { name: "agent", expiresInDays: 0 }), 400);
  const created = await (await expectStatus(await createToken({ Cookie: cookie }, { name: "agent", expiresInDays: 30 }), 201)).json();
  await expectStatus(await createToken({ Authorization: `Bearer ${created.token}` }, { name: "copy" }), 403);
  const [storedToken] = await db`SELECT to_jsonb(api_tokens)::text AS row FROM api_tokens WHERE subject = ${subject}`;
  assert.ok(!storedToken.row.includes(created.token));

  // A token for CI reaches the texts of its own project and nothing else, not even the repository it is connected to.
  for (const projects of [[], "x", ["Not a project"]]) await expectStatus(await createToken({ Cookie: cookie }, { name: "ci", projects }), 400);
  const limited = await (await expectStatus(await createToken({ Cookie: cookie }, { name: "ci", projects: [project] }), 201)).json();
  assert.deepEqual(limited.apiToken.projects, [project]);
  const asLimited = (method: string, path: string, body?: unknown) => userApi(new Request(origin + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${limited.token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), new URL(origin + path).pathname);
  await expectStatus(await asLimited("GET", `/api/projects/${project}/latest`), 200);
  for (const [method, path, body] of [
    ["GET", `/api/projects/${project}-other/latest`], ["GET", `/api/projects/${project}/../${project}-other/latest`],
    ["GET", "/api/workspace"], ["GET", "/api/connections"], ["PUT", `/api/connections/${project}`, { repo: "another" }], ["POST", `/api/connections/${project}/sync`], ["DELETE", `/api/connections/${project}`],
    ["GET", "/api/account/settings"], ["GET", "/api/account/tokens"], ["POST", "/api/account/tokens", { name: "more" }], ["GET", "/api/git/repos?provider=github"], ["GET", "/api/presets"], ["GET", "/api/texts/search?query=Hi"],
  ] as const) await expectStatus(await asLimited(method, path, body), 403);
  assert.equal((await (await expectStatus(await asLimited("GET", "/api/auth/config"), 200)).json()).user, null);
  await expectStatus(await asLimited("GET", `/api/projects/${project}%2F..%2Fother/latest`), 404);
  await db`DELETE FROM api_tokens WHERE subject = ${subject} AND name = 'ci'`;

  async function run(...args: string[]) {
    let out = "", err = "";
    const code = await cli(args, {
      env: { SCHMAEH_URL: origin, SCHMAEH_TOKEN: created.token },
      fetch: ((url: URL, init: RequestInit) => userApi(new Request(url, init), url.pathname)) as typeof fetch,
      read: async () => "", out: line => { out += line; }, raw: () => {}, err: line => { err += line; },
    });
    return { code, err, result: out ? JSON.parse(out) : undefined };
  }
  async function ok(...args: string[]) {
    const { code, err, result } = await run(...args);
    assert.equal(code, 0, `${args.join(" ")}: ${err}`);
    return result;
  }
  assert.equal((await ok("auth", "status")).user.sub, subject);
  // Without a browser session the token keeps working.
  await db`DELETE FROM sessions WHERE subject = ${subject}`;
  assert.equal((await ok("account", "update", "--ui-locale", "de-AT")).uiLocale, "de-AT");
  assert.equal((await run("projects", "connect", project, "--branch", "dev")).code, 1);
  await ok("projects", "connect", project, "--provider", "github", "--host", "https://github.com", "--owner", "o", "--repo", "r",
    "--default-locale", "fr", "--default-channel", "beta", "--catalog-path", "i18n.json");
  const changed = (await ok("projects", "connect", project, "--branch", "dev")).connection;
  assert.deepEqual([changed.provider, changed.repo, changed.branch, changed.default_locale, changed.default_channel, changed.catalog_path],
    ["github", "r", "dev", "fr", "beta", "i18n.json"]);
  assert.equal((await ok("projects", "connect", project, "--catalog-path", "", "--linked-username", "someone")).connection.catalog_path, "");
  const linkedProfile = { ...user, linkedAccounts: { github: { provider: "github", target: "github", userId: "1", username: "other", host: "https://github.com" } } };
  await db`UPDATE api_tokens SET profile = ${JSON.stringify(linkedProfile)}::text::jsonb WHERE subject = ${subject}`;
  const partial = (await ok("projects", "connect", project, "--branch", "main")).connection;
  assert.deepEqual([partial.linked_user_id, partial.linked_username], [null, "someone"]);
  await ok("maintenance", "schedule", project, "--auto-sync-enabled", "--auto-sync-interval-minutes", "60");
  const schedule = (await ok("maintenance", "schedule", project, "--no-auto-translate-enabled")).maintenance;
  assert.deepEqual([schedule.auto_sync_enabled, schedule.auto_sync_interval_minutes], [true, 60]);
  await ok("languages", "set", project, "de-AT", "--name", "Deutsch", "--instructions", "Du", "--glossary", '{"File":"Datei"}');
  const language = (await ok("languages", "set", project, "de-AT", "--parent-locale", "de")).locale;
  assert.deepEqual([language.name, language.instructions, language.glossary, language.parent_locale], ["Deutsch", "Du", { File: "Datei" }, "de"]);
  const missing = (await ok("translations", "list", project, "de-AT", "--missing")).translations.map((entry: { key: string }) => entry.key).sort();
  assert.deepEqual(missing, ["app.new"]);
  assert.equal((await ok("drafts", "save", project, "latest", "de-AT", "--messages", '{"app.new":"Neu"}')).saved, 1);
  assert.ok((await ok("projects", "overview", project)).locales.length);
  await ok("catalogs", "publish", project, "latest", "de-AT", "--channel", "stable");
  assert.ok((await ok("delivery", "release", project, "stable", "latest")).bundles["de-AT"]);

  // Who wrote what, looking, taking back, and finding a text by what somebody saw.
  type Listed = { key: string; value: string | null; origin: string | null; author: string | null; checkedAt: string | null };
  const readText = async (key: string) => ((await ok("texts", "list", project, "de-AT")).texts as Listed[]).find(item => item.key === key)!;
  assert.deepEqual([(await readText("app.new")).origin, (await readText("app.new")).author], ["cli", "Smoke"]);
  assert.ok((await readText("app.files")).value);
  await ok("drafts", "save", project, "latest", "de-AT", "--messages", '{"app.new":"Ganz neu"}');
  const [found] = (await ok("texts", "search", "--query", "ganz neu")).texts.filter((item: { project: string }) => item.project === project);
  assert.deepEqual([found.key, found.locale, found.value], ["app.new", "de-AT", "Ganz neu"]);
  assert.deepEqual((await ok("texts", "history", project, "de-AT", "--key", "app.new")).changes.map((item: { value: string }) => item.value), ["Ganz neu", "Neu"]);
  await ok("texts", "undo", project, "de-AT", "--key", "app.new");
  assert.equal((await readText("app.new")).value, "Neu");
  const live = async (locale = "de-AT") => {
    const { catalog: latest } = await ok("projects", "latest", project);
    const base = `/v1/projects/${project}/channels/beta/catalogs/${latest}`;
    const { bundles } = await (await request(`${base}/release.json`, "GET", undefined, false)).json();
    return bundles?.[locale] && (await (await request(`${base}/locales/${locale}/${bundles[locale]}.json`, "GET", undefined, false)).json()).messages;
  };
  assert.equal((await live())["app.new"], "Neu");
  await db`UPDATE drafts SET origin = 'ai', checked_at = NULL WHERE project = ${project} AND key = 'app.new'`;
  // A changed voice looks at AI's texts again, and changing it back takes the doubt away.
  const doubt = async () => ((await ok("texts", "list", project, "de-AT")).texts as { key: string; concern: { code: string } | null }[]).find(item => item.key === "app.new")!.concern?.code;
  const { source: english } = (await ok("texts", "list", project, "de-AT")).texts.find((item: { key: string }) => item.key === "app.new");
  await ok("languages", "describe", project, "de-AT", "--glossary", JSON.stringify({ [english]: "Frischware" }));
  assert.equal(await doubt(), "glossary");
  const inOldVoice = async () => (await ok("workspace", "get")).projects.find((item: { project: string }) => item.project === project).languages[0].oldVoice;
  const old = await inOldVoice();
  assert.ok(old > 0);
  await ok("languages", "describe", project, "de-AT", "--glossary", '{"File":"Datei"}');
  assert.equal(await doubt(), undefined);
  assert.equal((await ok("texts", "check", project, "de-AT", "--keys", "app.new")).changed, 1);
  assert.ok((await readText("app.new")).checkedAt);
  // Taking a voice back means that nothing is in another one, and the same words from AI stay read.
  assert.equal(await inOldVoice(), 0);
  const catalogId = (await latestCatalogId(db, project))!;
  const written = { project, catalogId, catalog: (await loadCatalog(db, project, catalogId))!, locale: "de-AT" };
  await writeTexts(db, written, { "app.new": { value: "Neu", reviewed: true } }, { origin: "ai", author: null });
  assert.ok((await readText("app.new")).checkedAt);
  // A person's text is only asked about when it fitted the voice before and no longer does.
  await ok("drafts", "save", project, "latest", "de-AT", "--messages", '{"app.new":"Neu"}');
  await ok("languages", "describe", project, "de-AT", "--glossary", JSON.stringify({ [english]: "Frischware" }));
  assert.deepEqual([await doubt(), (await readText("app.new")).origin, (await readText("app.new")).checkedAt], ["glossary", "cli", null]);
  assert.equal((await ok("texts", "check", project, "de-AT", "--keys", "app.new")).changed, 1);
  await ok("languages", "describe", project, "de-AT", "--glossary", JSON.stringify({ [english]: "Frischware" }), "--instructions", "Du, kurz");
  assert.ok((await readText("app.new")).checkedAt);
  await ok("languages", "describe", project, "de-AT", "--glossary", '{"File":"Datei"}', "--instructions", "Du");
  assert.ok((await readText("app.new")).checkedAt);

  // The report, putting something off, and a language that is removed and comes back.
  const state = async () => { const all = await ok("workspace", "get"); return { ...all, own: all.projects.find((item: { project: string }) => item.project === project) }; };
  await ok("workspace", "set-aside", "--item", `missing:${project}:de-AT`, "--amount", "2");
  assert.deepEqual((await state()).setAside, { [`missing:${project}:de-AT`]: 2 });
  await ok("languages", "remove", project, "de-AT");
  assert.deepEqual([(await state()).own.languages.length, (await state()).own.removed], [0, [{ locale: "de-AT", name: "Deutsch" }]]);
  assert.deepEqual((await ok("delivery", "languages", project)).locales, []);
  assert.equal(await live(), undefined);
  // Nor does a new build ship a language that was removed.
  const build = await ok("delivery", "snapshot", project, "beta", "--catalog", JSON.stringify(await ok("catalogs", "get", project, "latest")));
  assert.equal(build.bundles["de-AT"], undefined);
  const back = (await ok("languages", "describe", project, "de-AT")).locale;
  assert.deepEqual([back.name, back.instructions, back.glossary], ["Deutsch", "Du", { File: "Datei" }]);
  assert.equal((await state()).own.languages[0].missing, 0);
  assert.equal((await live())["app.new"], "Neu");
  // A disconnected app comes back as it was.
  const { own: before } = await state();
  await ok("projects", "disconnect", project);
  const without = await state();
  assert.deepEqual([without.own, without.disconnected.map((item: { project: string }) => item.project)], [undefined, [project]]);
  await ok("projects", "reconnect", project);
  const again = await state();
  assert.deepEqual([again.own.repo, again.own.schedule, again.own.languages[0].missing, again.disconnected], [before.repo, before.schedule, 0, []]);
  // An app that never had texts leaves no trace, but disconnecting it can still be taken back.
  await ok("projects", "connect", `${project}-empty`, "--provider", "github", "--host", "https://github.com", "--owner", "o", "--repo", "empty");
  await ok("projects", "disconnect", `${project}-empty`);
  assert.deepEqual((await state()).disconnected, []);
  await ok("projects", "reconnect", `${project}-empty`);
  await db`DELETE FROM project_connections WHERE project = ${`${project}-empty`}`;
  // Where the settings leave missing texts to people, fetching brings back what earlier versions had, keeps it live and asks AI for nothing.
  const current = (await loadCatalog(db, project, catalogId))!, outside = globalThis.fetch, asked = calls;
  let commit = "f";
  const files = { ...current, entries: { ...current.entries, "app.fresh": { kind: "text", source: "Fresh" } } as typeof current.entries };
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (!String(input).startsWith("https://api.github.com/")) return outside(input, init);
    return Response.json(String(input).includes("/branches/") ? { commit: { sha: commit.repeat(40) } } : { content: JSON.stringify(files) });
  }) as typeof fetch;
  try {
    await ok("maintenance", "fetch", project);
    for (let i = 0; i < 50 && ((await state()).own.texts !== before.texts + 1 || (await state()).own.languages[0].missing !== 1); i++) await Bun.sleep(40);
    assert.deepEqual([(await state()).own.languages[0].missing, (await readText("app.new")).value, (await readText("app.fresh")).value, (await live())["app.new"], calls], [1, "Neu", null, "Neu", asked]);
    // So does the schedule, which nobody is signed in for: the next version must not start in English.
    commit = "a";
    files.entries["app.fresher"] = { kind: "text", source: "Fresher" };
    assert.equal((await runProjectMaintenance(db, project, { translatorFor: async () => translate })).ok, true);
    assert.deepEqual([(await state()).own.languages[0].missing, (await readText("app.new")).value, (await live())["app.new"], calls], [2, "Neu", "Neu", asked]);
    // Texts from before edits had a time: the latest version has the right one. A language nobody set up is carried over as well.
    const { catalog: latest } = await ok("projects", "latest", project);
    await ok("drafts", "save", project, "latest", "fr", "--messages", '{"app.new":"Nouveau"}');
    for (const [i, start] of ["c", "d", "e"].entries()) {
      await db`UPDATE drafts SET updated_at = NULL WHERE project = ${project}`;
      await db`UPDATE drafts SET value = 'Veraltet' WHERE project = ${project} AND locale = 'de-AT' AND key = 'app.new' AND catalog <> ${(await latestCatalogId(db, project))!}`;
      commit = start;
      files.entries[`app.more${i}`] = { kind: "text", source: `More ${i}` };
      assert.equal((await runProjectMaintenance(db, project, {})).ok, true);
      assert.notEqual(await latestCatalogId(db, project), latest);
      assert.deepEqual([(await live())["app.new"], (await live("fr"))["app.new"]], ["Neu", "Nouveau"]);
    }
    // An answer without a single text is a failure that says so.
    const silent = { forceTranslate: true, translatorFor: async () => async () => ({}) };
    await runProjectMaintenance(db, project, silent);
    assert.equal((await state()).own.languages[0].problem.code, "ai_failed");
    // Also when the same run carried something over.
    commit = "b";
    files.entries["app.last"] = { kind: "text", source: "Last" };
    await runProjectMaintenance(db, project, silent);
    assert.deepEqual([(await live())["app.new"], (await state()).own.languages[0].problem.code], ["Neu", "ai_failed"]);
  } finally { globalThis.fetch = outside; }
  await db`UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE subject = ${subject}`;
  assert.match((await run("projects", "list")).err, /401/);
  await db`UPDATE api_tokens SET expires_at = NULL WHERE subject = ${subject}`;
  const [listed] = (await ok("tokens", "list")).tokens;
  assert.ok(listed.lastUsedAt);
  await ok("tokens", "revoke", listed.id);
  assert.match((await run("projects", "list")).err, /401/);

  // Logins outlast the browser session for users with API tokens or projects.
  let refreshes = 0;
  let ended = false;
  let vaultReads: string[] = [];
  const provider = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/.well-known/openid-configuration")) {
      return Response.json({ authorization_endpoint: "https://id.example/auth", token_endpoint: "https://id.example/token", userinfo_endpoint: "https://id.example/me" });
    }
    if (url === "https://id.example/token") {
      if (ended) return Response.json({ error: "invalid_grant" }, { status: 400 });
      // Like a real provider, a replaced refresh token must never come back.
      assert.equal(new URLSearchParams(String(init!.body)).get("refresh_token"), `refresh-${refreshes}`);
      await Bun.sleep(50);
      refreshes++;
      return Response.json({ access_token: `access-${refreshes}`, refresh_token: `refresh-${refreshes}`, expires_in: 3600 });
    }
    if (new Headers(init!.headers).get("Authorization") !== `Bearer access-${refreshes}`) return new Response(null, { status: 401 });
    vaultReads.push(url.split("/").at(-2)!);
    return Response.json({ access_token: "git-token" });
  }) as typeof fetch;
  const bothLinked = { ...linkedProfile, linkedAccounts: { ...linkedProfile.linkedAccounts, gitea: { ...linkedProfile.linkedAccounts.github, provider: "gitea", target: "gitea" } } };
  const loginSession = (id: string, age: string) => db`INSERT INTO sessions (id, subject, provider, profile, created_at, expires_at)
    VALUES (${id}, ${subject}, 'oidc', ${JSON.stringify({ ...bothLinked, _accessToken: "access-0", _refreshToken: "refresh-0", _accessTokenExpiresAt: 1 })}::text::jsonb,
      now() - ${age}::interval, now() + interval '1 hour')`;
  const sessionIds = async () => (await db`SELECT id FROM sessions WHERE subject = ${subject} ORDER BY id`).map((row: { id: string }) => row.id);
  const expireAccess = () => db`UPDATE sessions SET profile = jsonb_set(profile, '{_accessTokenExpiresAt}', '1') WHERE subject = ${subject}`;
  const nextDay = async () => {
    await db`UPDATE sessions SET maintained_at = now() - interval '2 days' WHERE subject = ${subject}`;
    vaultReads = [];
    await maintainLogins(db, auth, provider);
  };
  await loginSession(`${subject}-old`, "2 days");
  await loginSession(subject, "1 day");
  await db`UPDATE sessions SET expires_at = now() WHERE id = ${`${subject}-old`}`;
  await expectStatus(await userApi(new Request(origin + "/api/auth/logout", { method: "POST", headers: { Cookie: cookie } }), "/api/auth/logout"), 200);
  await expectStatus(await userApi(new Request(origin + "/api/connections", { headers: { Cookie: cookie } }), "/api/connections"), 401);
  await nextDay();
  assert.deepEqual([await sessionIds(), refreshes, vaultReads.sort()], [[subject], 1, ["gitea", "github"]]);
  // Both Git logins are renewed even when other use has kept the access token fresh, but only once a day.
  await nextDay();
  assert.deepEqual([refreshes, vaultReads.sort()], [1, ["gitea", "github"]]);
  await maintainLogins(db, auth, provider);
  assert.equal(vaultReads.length, 2);
  await expireAccess();
  const parallel = await Promise.all([1, 2, 3].map(async () => getFederatedAccessToken(auth, await latestSession(db, subject), "github", db, provider)));
  assert.deepEqual([parallel, refreshes], [["git-token", "git-token", "git-token"], 2]);
  ended = true;
  await expireAccess();
  await nextDay();
  assert.equal((await latestSession(db, subject))?.refreshToken, undefined);

  // Someone else changing the settings keeps the owner; picking another repository makes them the owner.
  const other = `${subject}-2`;
  await db`INSERT INTO sessions (id, subject, provider, profile, expires_at)
    VALUES (${other}, ${other}, 'oidc', ${JSON.stringify({ ...user, sub: other })}::text::jsonb, now() + interval '1 hour')`;
  const otherCookie = `schmaeh_session=${other}.${createHmac("sha256", auth.sessionSecret).update(other).digest("base64url")}`;
  const ownerAfter = async (change: Record<string, string>) => {
    await expectStatus(await userApi(new Request(`${origin}/api/connections/${project}`, {
      method: "PUT", headers: { "Content-Type": "application/json", Cookie: otherCookie }, body: JSON.stringify(change),
    }), `/api/connections/${project}`), 200);
    return (await db`SELECT created_by FROM project_connections WHERE project = ${project}`)[0].created_by;
  };
  assert.equal(await ownerAfter({ branch: "next" }), subject);
  assert.equal(await ownerAfter({ repo: "another" }), other);

  // Without a project, an API token keeps the signed-out login until the token expires.
  await db`INSERT INTO api_tokens (id, token_hash, subject, name, hint, profile) VALUES (${subject}, ${subject}, ${subject}, 'agent', '', '{}')`;
  await maintainLogins(db, auth, provider);
  assert.deepEqual(await sessionIds(), [subject]);
  await db`UPDATE api_tokens SET expires_at = now() WHERE subject = ${subject}`;
  await maintainLogins(db, auth, provider);
  assert.deepEqual(await sessionIds(), []);
  await db`DELETE FROM sessions WHERE subject = ${other}`;

  // The running build's own catalog is the latest one of Schmäh's own project.
  const ownBuild = "b".repeat(40);
  await syncSelfCatalog(db, undefined, ownBuild);
  const [own] = await db`SELECT catalog FROM catalog_commits WHERE project = 'schmaeh' AND git_commit = ${ownBuild}`;
  assert.equal((await (await expectStatus(await request("/api/projects/schmaeh/latest"), 200)).json()).catalog, own.catalog);
  await db`DELETE FROM catalog_commits WHERE project = 'schmaeh' AND git_commit = ${ownBuild}`;
  console.log("PostgreSQL smoke passed: import, AI/reuse, review, immutable publication, history, report, ETag, SDK delivery, API tokens, CLI and lasting logins.");
} finally {
  await db.begin(async tx => {
    for (const table of ["releases", "bundles", "drafts", "catalog_commits", "catalogs", "project_locales", "translation_jobs", "text_changes", "rejected_texts", "language_changes", "project_connections"]) {
      await tx`DELETE FROM ${tx(table)} WHERE project = ${project}`;
    }
    for (const table of ["sessions", "api_tokens", "user_settings", "set_aside"]) await tx`DELETE FROM ${tx(table)} WHERE subject = ${subject}`;
  });
  await db.close();
}
