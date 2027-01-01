/**
 * New versions replace the running server at any time, so a restart must not cost anybody work. Runs the real server twice:
 * an AI run through two languages goes on after SIGTERM without a person, with the AI of whoever started it, an app whose Git host
 * is slow does not look busy forever, a migration ends nobody's save, and Schmäh's own German is there before AI writes any.
 * Needs a disposable, migrated PostgreSQL database in DATABASE_URL.
 */
import assert from "node:assert/strict";
import { SQL } from "bun";
import { createCatalog } from "../src/i18n/catalog";
import english from "../src/i18n/en.json";
import german from "./schmaeh-de-AT.json";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required; use a disposable database");
const db = new SQL(Bun.env.DATABASE_URL), token = crypto.randomUUID(), project = `restart-${token.slice(0, 8)}`, catalog = "1".repeat(64);
const asked: { locale: string; keys: string[] }[] = [];
let delay = 0;
const ai = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
  const { targetLocale, entries } = JSON.parse((await request.json() as { messages: { content: string }[] }).messages[1]!.content) as { targetLocale: string; entries: { key: string; source: string }[] };
  asked.push({ locale: targetLocale, keys: entries.map(entry => entry.key) });
  await Bun.sleep(delay);
  return Response.json({ choices: [{ message: { content: JSON.stringify(Object.fromEntries(entries.map(entry => [entry.key, `[${targetLocale}] ${entry.source}`]))) } }] });
} });

/** A Git host that does not answer in time. */
const git = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, async fetch() { await new Promise(done => { setTimeout(done, 40_000).unref(); }); return new Response(null, { status: 500 }); } });

async function start() {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }), port = probe.port!;
  await probe.stop(true);
  const child = Bun.spawn(["bun", "server/index.ts"], { stdout: "ignore", stderr: "inherit", env: {
    ...process.env, HOST: "127.0.0.1", PORT: String(port), SCHMAEH_ADMIN_TOKEN: token, OAUTH_CLIENT_ID: "", SCHMAEH_COMMIT: "c".repeat(40),
    CLIPROXY_URL: `http://127.0.0.1:${ai.port}`, CLIPROXY_API_KEY: "test", CLIPROXY_MODEL: "test",
  } });
  const url = `http://127.0.0.1:${port}`;
  await until("the server answers", async () => fetch(`${url}/api/health`).then(answer => answer.ok, () => false));
  return { url, async stop() { const from = Date.now(); child.kill("SIGTERM"); assert.equal(await child.exited, 0); return Date.now() - from; } };
}

async function until(what: string, done: () => Promise<boolean>, limit = 15_000) {
  for (const end = Date.now() + limit; !await done(); await Bun.sleep(50)) if (Date.now() > end) throw new Error(`Timed out waiting until ${what}`);
}

const written = async (locale: string) => Number((await db`SELECT count(*) AS n FROM drafts WHERE project = ${project} AND locale = ${locale}`)[0].n);
const running = async (locale: string) => (await db`SELECT 1 FROM translation_jobs WHERE project = ${project} AND locale = ${locale} AND status = 'running' AND NOT handed_over`).length > 0;
let server: Awaited<ReturnType<typeof start>> | undefined;
try {
  // Ten parts of the app, so ten questions to AI for each language.
  const texts = Object.fromEntries(Array.from({ length: 10 }, (_, part) => Array.from({ length: 3 }, (_, i) => [`part${part}.text${i}`, `Text ${part} ${i}`])).flat());
  await db`INSERT INTO catalogs (project, digest, data) VALUES (${project}, ${catalog}, ${JSON.stringify(createCatalog(texts))}::text::jsonb)`;
  await db`INSERT INTO catalog_commits (project, catalog, git_commit) VALUES (${project}, ${catalog}, ${"a".repeat(40)})`;
  await db`INSERT INTO project_connections (project, provider, host, owner, repo) VALUES (${project}, 'github', 'https://github.com', 'o', 'r')`;
  for (const locale of ["fr", "it"]) await db`INSERT INTO project_locales (project, locale, name) VALUES (${project}, ${locale}, ${locale})`;

  // Schmäh's own German: somebody changed one text in Schmäh, everything else is new to this database.
  const [first, second] = Object.keys(german) as (keyof typeof german)[];
  const old = createCatalog({ [first!]: english[first as keyof typeof english], [second!]: "Other English" });
  await db`INSERT INTO catalogs (project, digest, data) VALUES ('schmaeh', 'old', ${JSON.stringify(old)}::text::jsonb) ON CONFLICT DO NOTHING`;
  await db`INSERT INTO project_locales (project, locale, name) VALUES ('schmaeh', 'de-AT', 'de-AT') ON CONFLICT DO NOTHING`;
  const { entrySignature } = await import("../server/texts");
  await db`INSERT INTO drafts (project, catalog, locale, key, source_signature, value, reviewed, origin, author, updated_at)
    VALUES ('schmaeh', 'old', 'de-AT', ${first!}, ${entrySignature(old, first!)}, 'Von Hand', true, 'human', 'Resi', now()),
      ('schmaeh', 'old', 'de-AT', ${second!}, 'other English', 'Auch von Hand', true, 'human', 'Resi', now()) ON CONFLICT DO NOTHING`;

  server = await start();
  const own = async () => new Map((await db`SELECT key, value FROM drafts WHERE project = 'schmaeh' AND locale = 'de-AT' AND catalog <> 'old'` as { key: string; value: string }[]).map(row => [row.key, row.value]));
  await until("Schmäh's own German is there", async () => (await own()).size === Object.keys(english).length);
  const mine = await own();
  assert.deepEqual([mine.get(first!), mine.get(second!)], ["Von Hand", german[second!]]);
  assert.equal(asked.filter(question => question.locale === "de-AT").length, 0, "AI wrote German that the authors had written");
  const unchecked = await db`SELECT key, concern, concern_detail FROM drafts WHERE project = 'schmaeh' AND locale = 'de-AT' AND catalog <> 'old' AND checked_at IS NULL AND key <> ${first!}`;
  assert.deepEqual([...unchecked], [{ key: second!, concern: "replaced", concern_detail: { before: "Auch von Hand", source: "Other English" } }], "Nobody hears that new German replaced theirs");

  // A run in French, and one in Italian that is still at its first question. The server has to go in the middle of both.
  delay = 400;
  const translate = (locale: string) => fetch(`${server!.url}/api/projects/${project}/locales/${locale}/translate`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await translate("fr")).status, 202);
  await until("French is under way", async () => await written("fr") >= 6);
  delay = 20_000;
  assert.equal((await translate("it")).status, 202);
  await until("Italian is under way", () => running("it"));
  // Somebody other than the server's administrator had started the French one.
  await db`UPDATE translation_jobs SET started_by = 'resi' WHERE project = ${project} AND locale = 'fr'`;
  const took = await server.stop(), before = await written("fr");
  assert.ok(took < 5_000, `The server took ${took} ms to stop`);
  assert.ok(before < 30 && await written("it") === 0);

  // Another version comes and goes before either is done, then one that stays.
  delay = 300;
  server = await start();
  await until("the next server goes on", async () => await running("fr") || await running("it"));
  await server.stop();
  assert.ok(await written("fr") + await written("it") < 60);
  delay = 0;
  server = await start();
  await until("both languages are complete", async () => await written("fr") === 30 && await written("it") === 30 && !await running("fr") && !await running("it"));
  await until("the runs have ended", async () => (await db`SELECT 1 FROM translation_jobs WHERE project = ${project} AND status = 'running'`).length === 0);
  const ends = await db`SELECT locale, status, problem, completed_keys, started_by FROM translation_jobs WHERE project = ${project}` as { locale: string; status: string; problem: string | null; completed_keys: number; started_by: string | null }[];
  assert.ok(ends.every(job => job.status === "completed" && !job.problem && job.completed_keys > 0 && job.started_by === (job.locale === "fr" ? "resi" : null)), JSON.stringify(ends));
  const live = await (await fetch(`${server.url}/v1/projects/${project}/channels/stable/catalogs/${catalog}/release.json`)).json() as { bundles: Record<string, string> };
  assert.deepEqual(Object.keys(live.bundles).sort(), ["fr", "it"]);

  // The next version prepares the database while somebody is saving. Each has a table the other needs.
  let migration: Bun.Subprocess | undefined;
  await db.begin(async tx => {
    await tx`SELECT 1 FROM drafts LIMIT 1`;
    migration = Bun.spawn(["bun", "server/migrate.ts"], { stdout: "ignore", stderr: "inherit" });
    await until("the migration waits", async () => (await db`SELECT 1 FROM pg_locks WHERE NOT granted AND relation = 'drafts'::regclass`).length > 0);
    await tx`UPDATE project_connections SET updated_at = now() WHERE project = ${project}`;
  });
  assert.equal(await migration!.exited, 0);

  // Kubernetes kills the server after 30 seconds, of which 5 are gone before SIGTERM.
  await db`UPDATE project_connections SET provider = 'gitea', host = ${`http://127.0.0.1:${git.port}`} WHERE project = ${project}`;
  const status = async () => (await db`SELECT last_maintenance_status AS status FROM project_connections WHERE project = ${project}`)[0].status as string | null;
  assert.equal((await fetch(`${server.url}/api/projects/${project}/maintenance/fetch`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status, 202);
  await until("the app is being fetched", async () => await status() === "running");
  const slow = await server.stop();
  assert.ok(slow < 22_000, `The server took ${slow} ms to stop`);
  assert.equal(await status(), null, "The app looks busy forever");
  console.log(`Restart smoke passed: AI runs go on after a restart (stopped in ${took} ms with ${before} of 30 texts), Schmäh's own German comes with it, and a slow Git host holds nothing up (${slow} ms).`);
} finally {
  await server?.stop().catch(() => {});
  await ai.stop(true);
  await git.stop(true);
  await db.close();
}
