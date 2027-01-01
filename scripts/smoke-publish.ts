/**
 * What is live must survive every other save, import and branch. Runs the real API against a disposable, migrated PostgreSQL
 * database in DATABASE_URL.
 */
import assert from "node:assert/strict";
import { SQL } from "bun";
import { createApi } from "../server/api";
import { importCatalog, latestCatalogId } from "../server/texts";
import type { Catalog, Messages } from "../packages/client/src/protocol";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required; use a disposable database");
const db = new SQL(Bun.env.DATABASE_URL), token = crypto.randomUUID(), projects: string[] = [];
const api = createApi(db, token);

async function call(method: string, path: string, value?: unknown, status = 200) {
  const response = await api(new Request(`http://localhost${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: value === undefined ? undefined : JSON.stringify(value),
  }), path);
  assert.equal(response.status, status, `${method} ${path}: ${await response.clone().text()}`);
  return response.json() as Promise<any>;
}

let commits = 0;
/** An app of its own, so that the parts below run side by side. */
async function app() {
  const project = `publish-${crypto.randomUUID().slice(0, 12)}`, base = `/api/projects/${project}`;
  projects.push(project);
  await db`INSERT INTO project_connections (project, provider, host, owner, repo) VALUES (${project}, 'github', 'https://github.com', 'o', 'r')`;
  await db`INSERT INTO project_locales (project, locale, name) VALUES (${project}, 'de-AT', 'Deutsch')`;
  return {
    project,
    async add(texts: Record<string, string>, more: { branch?: boolean; gitCommit?: string } = {}): Promise<string> {
      const gitCommit = (++commits).toString(16).padStart(40, "0");
      return (await call("POST", `${base}/catalogs`, { gitCommit, catalog: catalogOf(texts), ...more }, 201)).catalog;
    },
    save: (catalog: string, messages: Messages, reviewed = true) => call("PUT", `${base}/catalogs/${catalog}/drafts/de-AT`, { messages, reviewed }),
    inherit: (catalog: string, inheritFrom: string) => call("POST", `${base}/catalogs/${catalog}/publish/de-AT`, { channel: "stable", inheritFrom }, 201),
    push: (texts: Record<string, string>, messages: Messages, more: Record<string, unknown> = {}, status = 200) =>
      call("POST", `${base}/texts/de-AT/push`, { gitCommit: (++commits).toString(16).padStart(40, "0"), catalog: catalogOf(texts), messages, ...more }, status),
    takeBack: (job: string, status = 200) => call("POST", `${base}/jobs/${job}/undo`, undefined, status),
    /** What a build gets before anybody has imported its texts. */
    build: async (texts: Record<string, string>): Promise<Messages> => (await call("POST", `/v1/projects/${project}/channels/stable/snapshot`, { catalog: catalogOf(texts) })).bundles["de-AT"]?.messages ?? {},
    undo: (key: string) => call("POST", `${base}/texts/de-AT/undo`, { key }),
    check: (key: string) => call("PUT", `${base}/texts/de-AT/check`, { keys: [key] }),
    async state() { const all = await call("GET", "/api/workspace"), mine = (item: { project: string }) => item.project === project; return { own: all.projects.find(mine), lately: all.lately.filter(mine) }; },
    cleanup: () => call("POST", `${base}/cleanup`),
    latest: async () => (await call("GET", `${base}/latest`)).catalog as string,
    missing: async () => (await call("GET", `${base}/overview`)).locales[0].missing as number,
    async live(catalog: string): Promise<Messages> {
      const [row] = await db`SELECT b.body FROM releases r JOIN bundles b USING (project, channel, catalog, locale, digest) WHERE r.project = ${project} AND r.catalog = ${catalog} AND r.locale = 'de-AT'`;
      return row ? JSON.parse(row.body).messages : {};
    },
  };
}
const catalogOf = (texts: Record<string, string>): Catalog => ({ v: 1, sourceLocale: "en", entries: Object.fromEntries(Object.entries(texts).map(([key, source]) => [key, { kind: "text" as const, source }])) });
const english = (amount: number) => Object.fromEntries(Array.from({ length: amount }, (_, i) => [`text${i}`, `English ${i}`]));
const german = (amount: number): Messages => Object.fromEntries(Array.from({ length: amount }, (_, i) => [`text${i}`, `Deutsch ${i}`]));
const size = (messages: Messages) => Object.keys(messages).length;

const parts: Record<string, () => Promise<void>> = {
  async "a save keeps what was only inherited, and people see it"() {
    const { add, save, inherit, live, missing, project, undo } = await app();
    const first = await add(english(10));
    await save(first, german(10));
    const second = await add({ ...english(10), added: "Added" });
    // As it was before an import carried anything over.
    await db`DELETE FROM drafts WHERE project = ${project} AND catalog = ${second}`;
    await db`DELETE FROM releases WHERE project = ${project} AND catalog = ${second}`;
    await inherit(second, first);
    assert.equal(await missing(), 1);
    await save(second, { added: "Dazu" });
    assert.deepEqual(await live(second), { ...german(10), added: "Dazu" });
    // Live texts stay even where somebody deleted what was stored, and taking one back still takes it out.
    await db`DELETE FROM drafts WHERE project = ${project} AND catalog = ${second} AND key <> 'added'`;
    await undo("added");
    assert.deepEqual(await live(second), german(10));
  },

  async "the first save of a version that was imported before imports carried over keeps the rest"() {
    const { add, save, live, project } = await app();
    await save(await add(english(10)), german(10));
    const second = await add({ ...english(10), added: "Added" });
    await db`DELETE FROM drafts WHERE project = ${project} AND catalog = ${second}`;
    await db`DELETE FROM releases WHERE project = ${project} AND catalog = ${second}`;
    await save(second, { added: "Dazu" });
    assert.equal(size(await live(second)), 11);
  },

  async "an import carries over what did not change, but no draft that was never live"() {
    const { add, save, live, project } = await app();
    const first = await add({ same: "Same", changed: "Before", draft: "Draft", shown: "Shown" });
    await save(first, { same: "Gleich", changed: "Vorher" });
    await save(first, { shown: "Sichtbar" }, false);
    await db`INSERT INTO drafts (project, catalog, locale, key, source_signature, value, reviewed, origin)
      SELECT project, catalog, locale, 'draft', ${(await import("../server/texts")).entrySignature(catalogOf({ draft: "Draft" }), "draft")}, 'Entwurf', false, 'ai' FROM drafts WHERE project = ${project} AND key = 'same'`;
    assert.deepEqual(await live(await add({ same: "Same", changed: "After", draft: "Draft", shown: "Shown" })), { same: "Gleich", shown: "Sichtbar" });
  },

  async "a branch never becomes the latest, and its wording stays its own"() {
    const { add, save, live, latest, cleanup, build, project } = await app();
    const main = await add(english(5));
    await save(main, german(5));
    const branch = await add({ text0: "English 0", fresh: "Fresh" }, { branch: true });
    assert.equal(await latest(), main);
    await save(branch, { text0: "Vom Zweig", fresh: "Frisch" });
    assert.equal((await live(await add({ ...english(5), other: "Other" }, { branch: true }))).text0, "Deutsch 0");
    assert.deepEqual(await build({ ...english(5), next: "Next" }), german(5));
    // Nobody's cleanup deletes what a branch has just added, and after the merge it is there.
    assert.equal((await cleanup()).removedRows, 0);
    const merged = await add({ ...english(5), fresh: "Fresh" });
    assert.equal(await latest(), merged);
    assert.deepEqual(await live(merged), { ...german(5), fresh: "Frisch" });
    // A branch nobody touched for months does not count any more.
    await db`UPDATE catalog_commits SET imported_at = now() - interval '91 days' WHERE project = ${project} AND branch`;
    await add(english(5));
    assert.equal((await cleanup()).removedKeys, 1);
    assert.equal(size(await live(merged)), 6);
  },

  async "a branch with the texts of an older main version does not bring that one back"() {
    const { add, save, build } = await app();
    await save(await add(english(5)), german(5));
    await save(await add({ ...english(5), later: "Later" }), { later: "Später" });
    await add(english(5), { branch: true });
    assert.deepEqual(await build({ ...english(5), later: "Later", next: "Next" }), { ...german(5), later: "Später" });
  },

  async "a correction on main survives the merge of a branch with the same texts, and no draft goes live with it"() {
    const { add, save, live, latest, check, project } = await app();
    const main = await add(english(3));
    await save(main, german(3));
    const texts = { ...english(3), fresh: "Fresh" };
    const branch = await add(texts, { branch: true });
    await save(branch, { fresh: "Frisch", text2: "Neuer vom Zweig" });
    await db`UPDATE drafts SET origin = 'ai', checked_at = NULL WHERE project = ${project} AND key = 'text1'`;
    await db`UPDATE drafts SET value = 'Entwurf', reviewed = false WHERE project = ${project} AND catalog = ${branch} AND key = 'fresh'`;
    // Live without approval is live all the same.
    await save(main, { text0: "Richtiggestellt" }, false);
    await check("text1");
    assert.equal(await add(texts), branch);
    assert.equal(await latest(), branch);
    assert.deepEqual(await live(branch), { text0: "Richtiggestellt", text1: "Deutsch 1", text2: "Neuer vom Zweig", fresh: "Frisch" });
    assert.ok((await db`SELECT checked_at FROM drafts WHERE project = ${project} AND catalog = ${branch} AND key = 'text1'`)[0].checked_at);
    // Saying an old text again does not make it newer than a correction.
    await save(main, { text1: "Auch richtiggestellt" });
    await save(branch, { text1: "Deutsch 1" });
    const old = await add({ ...english(3), old: "Old" }, { branch: true });
    assert.equal((await live(old)).text1, "Auch richtiggestellt");
    const [{ git_commit }] = await db`SELECT git_commit FROM catalog_commits WHERE project = ${project} AND catalog = ${main}`;
    // An old pipeline that runs again does not bring the old version back. A revert is a new commit.
    await add(english(3), { gitCommit: git_commit });
    assert.equal(await latest(), branch);
    await add(english(3));
    assert.equal(await latest(), main);
  },

  async "a push of a branch is all or nothing, and says what is missing, wrong or in conflict"() {
    const { project, add, save, push, live, latest, check } = await app();
    const main = await add({ "menu.open": "Open", "menu.close": "Close", "menu.title": "Your menu" });
    await save(main, { "menu.open": "Öffnen", "menu.close": "Schließen", "menu.title": "Dein Menü" });
    const texts = { "menu.open": "Open", "menu.close": "Close", "menu.title": "Your big menu", "menu.fresh": "Fresh" };
    const everything = async () => JSON.stringify(await Promise.all(["catalogs", "catalog_commits", "drafts", "releases", "bundles", "translation_jobs", "text_changes"].map(table => db`SELECT to_jsonb(t) AS row FROM ${db(table)} t WHERE project = ${project} ORDER BY 1`)));
    const before = await everything();
    const plan = await push(texts, {}, { dryRun: true, gitCommit: undefined });
    assert.deepEqual([plan.published, plan.missingCount, plan.missing], [false, 2, [
      { key: "menu.fresh", source: "Fresh" }, { key: "menu.title", source: "Your big menu", before: { source: "Your menu", translation: "Dein Menü" } },
    ]]);
    assert.deepEqual(plan.nearby.menu, [{ key: "menu.open", source: "Open", translation: "Öffnen" }, { key: "menu.close", source: "Close", translation: "Schließen" }]);
    const refused = await push(texts, { "menu.fresh": "Frisch {{ x }}", "menu.nope": "Nix", "menu.close": "Zumachen" }, {}, 409);
    assert.deepEqual([refused.problems.map((item: { key: string }) => item.key), refused.conflicts.map((item: { key: string }) => item.key), refused.missingCount], [["menu.fresh", "menu.nope"], ["menu.close"], 2]);
    assert.match(refused.error, /menu\.nope.*menu\.close.*menu\.title/);
    await push(texts, { "menu.fresh": "Frisch" }, {}, 409);
    await push(texts, {}, { gitCommit: undefined, allowMissing: true }, 400);
    assert.equal(await everything(), before);

    const done = await push(texts, { "menu.fresh": "Frisch", "menu.title": "Dein großes Menü" });
    assert.deepEqual([done.published, done.written, done.texts, done.missingCount], [true, 2, 4, 0]);
    assert.deepEqual(await live(done.catalog), { "menu.open": "Öffnen", "menu.close": "Schließen", "menu.fresh": "Frisch", "menu.title": "Dein großes Menü" });
    assert.equal(await latest(), main);
    const [fresh] = await db`SELECT origin, checked_at, concern FROM drafts WHERE project = ${project} AND key = 'menu.fresh'`;
    assert.deepEqual({ ...fresh }, { origin: "ai", checked_at: null, concern: null });
    // An agent may improve what nobody has read. What a person has read is theirs.
    const again = await push(texts, { "menu.fresh": "Ganz frisch" });
    assert.deepEqual(again.changed, [{ key: "menu.fresh", before: "Frisch", now: "Ganz frisch", alsoOnMain: false }]);
    await push(texts, {}, { main: true });
    await check("menu.fresh");
    await push(texts, { "menu.fresh": "Neu" }, {}, 409);
    // A language nobody has, as in a typo, is an error.
    await db`UPDATE project_locales SET removed_at = now() WHERE project = ${project}`;
    await push(texts, {}, {}, 404);
  },

  async "a correction from a branch is one for the main version, and a push is taken back wherever it went"() {
    const { add, save, push, live, takeBack, check, undo } = await app();
    const main = await add(english(3));
    await save(main, german(3));
    const texts = { ...english(3), fresh: "Fresh" };
    const { catalog, job, changed } = await push(texts, { fresh: "Frisch", text0: "Besser" }, { replace: ["text0"] });
    assert.deepEqual(changed, [{ key: "text0", before: "Deutsch 0", now: "Besser", alsoOnMain: true }]);
    assert.equal((await live(main)).text0, "Besser");
    const merged = await push({ ...texts, other: "Other" }, { other: "Anderes" }, { main: true });
    assert.deepEqual(await live(merged.catalog), { ...german(3), text0: "Besser", fresh: "Frisch", other: "Anderes" });
    assert.equal((await takeBack(job)).undone, 2);
    assert.deepEqual([await live(main), await live(catalog), await live(merged.catalog)], [german(3), german(3), { ...german(3), other: "Anderes" }]);
    // And it does not come back with the next version.
    assert.deepEqual(await live(await add({ ...texts, more: "More" })), german(3));
    // What a person has read stays in every version, wherever they read it. A single text can be taken back after the merge, too.
    const read = await push({ ...english(3), one: "One", two: "Two" }, { one: "Eins", two: "Zwei" });
    const next = await push({ ...english(3), one: "One", two: "Two", three: "Three" }, { three: "Drei" }, { main: true });
    await check("one");
    assert.equal((await takeBack(read.job)).undone, 1);
    assert.deepEqual([await live(read.catalog), await live(next.catalog)], [{ ...german(3), one: "Eins" }, { ...german(3), one: "Eins", three: "Drei" }]);
    await undo("one");
    assert.deepEqual([await live(read.catalog), await live(next.catalog)], [german(3), { ...german(3), three: "Drei" }]);
  },

  async "a correction on a branch and on main is one change, for a person who reads it and for one who takes it back"() {
    const { add, save, push, live, takeBack, check, undo, state } = await app();
    const main = await add(english(3)), texts = { ...english(3), fresh: "Fresh" };
    await save(main, german(3));
    const { catalog, job } = await push(texts, { fresh: "Frisch", text0: "Besser", text1: "Auch besser" }, { replace: ["text0", "text1"] });
    await undo("text1");
    assert.deepEqual([(await live(main)).text1, (await live(catalog)).text1], ["Deutsch 1", "Deutsch 1"]);
    await check("text0");
    assert.equal((await state()).lately.find((item: { id: string }) => item.id === job).undoable, true);
    assert.equal((await takeBack(job)).undone, 1);
    await takeBack(job, 409);
    assert.deepEqual([await live(main), await live(catalog)], [{ ...german(3), text0: "Besser" }, { ...german(3), text0: "Besser" }]);
    // The merge brings nothing back.
    await push(texts, {}, { main: true, allowMissing: true });
    assert.deepEqual(await live(catalog), { ...german(3), text0: "Besser" });
  },

  async "a push leaves the news about the server's own agents alone"() {
    const { add, save, push, project, state } = await app();
    await save(await add(english(3)), { text0: "Deutsch 0" });
    await db`INSERT INTO translation_jobs (id, project, locale, status, problem, failed_keys, finished_at) VALUES (${project}, ${project}, 'de-AT', 'error', 'ai_failed', 2, now())`;
    await push({ fresh: "Fresh" }, { fresh: "Frisch" });
    const { own, lately } = await state();
    assert.deepEqual([own.languages[0].missing, own.languages[0].problem?.code, lately.filter((item: { what: string }) => item.what === "run").length], [2, "ai_failed", 2]);
  },

  async "a build that comes before its catalog has the texts of every merged branch, and main's wording"() {
    const { add, save, push, build, project } = await app();
    await save(await add(english(5)), german(5));
    await push({ ...english(5), a: "A" }, { a: "Ah" });
    await push({ ...english(5), b: "B" }, { b: "Beh" });
    await db`UPDATE drafts SET value = 'Nicht live' WHERE project = ${project} AND key = 'text0' AND catalog <> (SELECT catalog FROM catalog_commits WHERE project = ${project} AND NOT branch)`;
    assert.deepEqual(await build({ ...english(5), a: "A", b: "B", c: "C" }), { ...german(5), a: "Ah", b: "Beh" });
    // While main has the text but not live, as during an agent's work, the branch's still counts.
    await db`INSERT INTO drafts (project, catalog, locale, key, source_signature, value, reviewed, origin) SELECT d.project, c.catalog, d.locale, d.key, d.source_signature, 'Noch nicht live', true, 'ai'
      FROM drafts d JOIN catalog_commits c ON c.project = d.project AND NOT c.branch WHERE d.project = ${project} AND d.key = 'a' LIMIT 1`;
    assert.equal((await build({ ...english(5), a: "A", c: "C" })).a, "Ah");
    // Nobody ever published this one.
    await db`UPDATE drafts SET value = 'Nicht live' WHERE project = ${project} AND key = 'a'`;
    assert.deepEqual(await build({ ...english(5), a: "A", c: "C" }), german(5));
  },

  async "texts saved at the same time are all live"() {
    const { add, save, live } = await app();
    for (let round = 0; round < 15; round++) {
      const catalog = await add({ ...english(40), [`round${round}`]: "Round" });
      await Promise.all(Array.from({ length: 40 }, (_, i) => save(catalog, { [`text${i}`]: `Runde ${round}, ${i}` })));
      const now = await live(catalog);
      assert.ok(Array.from({ length: 40 }, (_, i) => now[`text${i}`] === `Runde ${round}, ${i}`).every(Boolean), `round ${round}`);
    }
  },

  async "an app with more texts than fit into one statement is carried over whole"() {
    const { add, save, live, project } = await app();
    const many = 11_000, first = await importCatalog(db, project, catalogOf(english(many)), "f".repeat(40));
    const texts = Object.entries(german(many));
    for (let i = 0; i < many; i += 2000) await save(first, Object.fromEntries(texts.slice(i, i + 2000)));
    const second = await add({ ...english(many), added: "Added" });
    assert.equal(size(await live(second)), many);
    assert.equal(await latestCatalogId(db, project), second);
  },
};

try {
  const results = await Promise.allSettled(Object.values(parts).map(check => check()));
  const failed = results.flatMap((result, i) => (result.status === "rejected" ? [new Error(`Failed: ${Object.keys(parts)[i]}`, { cause: result.reason })] : []));
  if (failed.length) throw new AggregateError(failed, failed.map(error => error.message).join("\n"));
  console.log(`Publishing smoke passed: ${Object.keys(parts).join("; ")}.`);
} finally {
  for (const project of projects) for (const table of ["releases", "bundles", "drafts", "catalog_commits", "catalogs", "project_locales", "text_changes", "translation_jobs", "rejected_texts", "project_connections"]) {
    await db`DELETE FROM ${db(table)} WHERE project = ${project}`;
  }
  await db.close();
}
