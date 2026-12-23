/** Runs the tasks and prints what each one costs. See README.md. */
import { SQL } from "bun";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Impossible, launchBrowser, User } from "./browser";
import { startFakes } from "./fakes";
import { seed } from "./seed";
import { addSession, admin, build, cookieFor, copyDatabase, migrate, repoRoot, startApp, startPostgres } from "./stack";
import { tasks, type Paths, type World } from "./tasks";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { root: { type: "string", default: repoRoot }, ui: { type: "string", default: "new" }, shots: { type: "string" }, verbose: { type: "boolean", short: "v" } },
});
const root = resolve(values.root);
const paths = (await import(`./paths/${values.ui}`)).default as Paths;
const chosen = positionals.length ? positionals.map(Number) : Object.keys(tasks).map(Number);

build(root);
const pg = await startPostgres();
const seeding = startFakes();
await admin(pg, async db => { for (const name of ["fresh", "full"]) await db.unsafe(`CREATE DATABASE "${name}"`); });
for (const name of ["fresh", "full"]) migrate(root, pg.url(name));
const first = await startApp({ root, databaseUrl: pg.url("full"), fakes: seeding.url });
await seed(first, seeding);
await first.stop();
const browser = await launchBrowser();
if (values.shots) mkdirSync(values.shots, { recursive: true });

type Result = { id: number; title: string; cost: number; penalties: string[]; steps: string[]; note?: string };

async function runTask(id: number): Promise<Result> {
  const task = tasks[id]!;
  const fakes = startFakes();
  await copyDatabase(pg, `task${id}`, task.fresh ? "fresh" : "full");
  const databaseUrl = pg.url(`task${id}`);
  const app = await startApp({ root, databaseUrl, fakes: fakes.url });
  const db = new SQL({ url: databaseUrl, max: 1 });
  if (!task.fresh) {
    // The sample data points at the fake Git host of the run that seeded it.
    await db`UPDATE project_connections SET host = ${fakes.url}`;
    await addSession(db, "resi", fakes.url);
  } else {
    await fetch(`${fakes.url}/control`, { method: "POST", body: JSON.stringify({ person: "leo" }) });
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-GB" });
  context.setDefaultTimeout(5000);
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route: any) => route.abort());
  if (!task.fresh) {
    const [name, value] = cookieFor("resi").split("=");
    await context.addCookies([{ name, value, url: app.url }]);
  }
  const page = await context.newPage();
  const user = new User(page, paths.screenOf);
  const world: World = {
    user, app, db, control: fakes.control,
    newTab: async url => { const tab = await context.newPage(); await tab.goto(url); await tab.waitForLoadState("networkidle").catch(() => {}); return tab; },
    live: async (project, locale, key) => {
      const { catalog } = await app.api(`/api/projects/${project}/latest`);
      const base = `${app.url}/v1/projects/${project}/channels/stable/catalogs/${catalog}`;
      const release = await (await fetch(`${base}/release.json`)).json();
      return (await (await fetch(`${base}/locales/${locale}/${release.bundles[locale]}.json`)).json()).messages[key];
    },
  };
  const result: Result = { id, title: task.title, cost: 0, penalties: user.penalties, steps: user.steps };
  try {
    await task.before?.(world);
    await page.goto(app.url);
    await user.arrive();
    await paths.tasks[id]!(world);
    await task.done(world);
    result.cost = user.cost;
  } catch (cause) {
    result.cost = 50;
    result.note = `${cause instanceof Impossible ? "Cannot be done" : "FAILED"}: ${cause instanceof Error ? cause.message.split("\n").slice(0, 3).join(" ") : cause}`;
  }
  if (values.shots) await page.screenshot({ path: `${values.shots}/task${id}.png` }).catch(() => {});
  await context.close();
  await db.close();
  await app.stop();
  fakes.stop();
  return result;
}

const results: Result[] = [];
for (let i = 0; i < chosen.length; i += 5) results.push(...await Promise.all(chosen.slice(i, i + 5).map(runTask)));
await browser.close();
seeding.stop();
pg.stop();

for (const { id, title, cost, penalties, steps, note } of results) {
  console.log(`${String(id).padStart(2)}  ${String(cost).padStart(3)}  ${title}${note ? `\n         ${note}` : ""}${penalties.map(why => `\n         +10 ${why}`).join("")}`);
  if (values.verbose) console.log(steps.map(step => `           ${step}`).join("\n"));
}
console.log(`    ${String(results.reduce((sum, item) => sum + item.cost, 0)).padStart(4)}  total`);
if (results.some(item => item.note?.startsWith("FAILED"))) process.exitCode = 1;
