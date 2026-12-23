/**
 * The app with sample data, to click through by hand. Everything keeps running until it is stopped.
 *
 *   bun tests/ux/demo.ts start    start it (keeps the data from last time) and print the address
 *   bun tests/ux/demo.ts reseed   start over with fresh sample data; `reseed --many` with 20 apps, some in 40 languages
 *   bun tests/ux/demo.ts stop     stop everything; `stop --forget` also deletes the data
 *
 * AI, Git and the sign-in service are fakes on this machine. The browser is signed in by the small proxy in front
 * of the app, which hands out the seeded session; the app itself knows nothing about it.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startFakes } from "./fakes";
import { seed, seedInterface } from "./seed";
import { seedMany } from "./seed-many";
import { admin, cookieFor, migrate, repoRoot, startApp, startPostgres } from "./stack";

const ports = { proxy: 4747, app: 4748, fakes: 4749, postgres: 4750 };
const url = `http://localhost:${ports.proxy}`;
const dir = join(import.meta.dir, ".demo");
const pidFile = join(dir, "pid");
const seedFile = join(dir, "seed");
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const running = () => { const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0; return pid && alive(pid) ? pid : 0; };

/** Runs until it is told to stop. */
async function serve(fresh: boolean, many: boolean) {
  const pg = await postgres();
  // Slow enough to watch, and yesterday's release is not the newest one any more: fetching brings new texts.
  const fakes = startFakes(ports.fakes, { aiDelay: 700, revision: 3 });
  const databaseUrl = pg.url("demo");
  const app = await startApp({ root: repoRoot, databaseUrl, fakes: fakes.url, port: ports.app, log: join(dir, "app.log") });
  if (fresh) {
    await seed(app, fakes);
    await seedInterface(app, repoRoot);
    if (many) await seedMany(app.databaseUrl);
    writeFileSync(seedFile, String(Date.now()));
  }
  const round = readFileSync(seedFile, "utf8");
  let signedOut = false;
  Bun.serve({
    hostname: "localhost", port: ports.proxy, idleTimeout: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      const headers = new Headers(request.headers);
      const cookies = headers.get("Cookie") ?? "";
      const stale = !cookies.includes(`demo_seed=${round}`);
      const signIn = !signedOut && (stale || !cookies.includes("schmaeh_session="));
      if (signIn) headers.set("Cookie", cookieFor("resi"));
      if (pathname === "/api/auth/logout") signedOut = true;
      const answer = await fetch(`http://127.0.0.1:${ports.app}${pathname}${search}`, {
        method: request.method, headers, body: request.body, redirect: "manual", signal: request.signal,
      });
      const response = new Response(answer.body, { status: answer.status, headers: answer.headers });
      if (headers.get("Accept")?.includes("text/html") && answer.status === 200) {
        if (signIn) response.headers.append("Set-Cookie", `${cookieFor("resi")}; Path=/; HttpOnly; SameSite=Lax`);
        if (stale) {
          // Half-typed texts and places from before the reseed belong to data that is gone.
          response.headers.append("Set-Cookie", `demo_seed=${round}; Path=/; SameSite=Lax`);
          response.headers.set("Clear-Site-Data", '"storage"');
        }
      }
      return response;
    },
  });
  writeFileSync(pidFile, String(process.pid));
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { rmSync(pidFile, { force: true }); process.exit(0); });
}

const postgres = () => startPostgres({ dir, port: ports.postgres });

async function start(fresh: boolean, many = false) {
  mkdirSync(dir, { recursive: true });
  await halt();
  const first = fresh || !existsSync(seedFile);
  const pg = await postgres();
  if (first) {
    rmSync(seedFile, { force: true });
    await admin(pg, async db => { await db.unsafe('DROP DATABASE IF EXISTS "demo" WITH (FORCE)'); await db.unsafe('CREATE DATABASE "demo"'); });
  }
  migrate(repoRoot, pg.url("demo"));
  const log = Bun.file(join(dir, "demo.log"));
  const child = Bun.spawn(["bun", import.meta.path, "serve", ...(first ? [many ? "many" : "fresh"] : [])], { cwd: repoRoot, stdin: "ignore", stdout: log, stderr: log, detached: true });
  child.unref();
  for (let i = 0; !running() || !await fetch(`${url}/api/health`).then(answer => answer.ok, () => false); i++) {
    if (i > 300 || child.exitCode !== null) throw new Error(`The demo did not start:\n${await log.text()}`);
    await Bun.sleep(100);
  }
  console.log(`${first ? "Fresh sample data. " : ""}Schmäh is running at ${url}\nReseed: bun tests/ux/demo.ts reseed\nStop:   bun tests/ux/demo.ts stop`);
}

/** Stops the app and the fakes; Postgres stays. */
async function halt() {
  const pid = running();
  if (!pid) return;
  process.kill(pid, "SIGTERM");
  while (alive(pid)) await Bun.sleep(30);
}

const [command, option] = process.argv.slice(2);
if (command === "serve") await serve(option === "fresh" || option === "many", option === "many");
else if (command === "start") { await start(false); process.exit(0); }
else if (command === "reseed") { await start(true, option === "--many"); process.exit(0); }
else if (command === "stop") {
  await halt();
  if (existsSync(join(dir, "pg", "postmaster.pid"))) (await postgres()).stop();
  if (option === "--forget") rmSync(dir, { recursive: true, force: true });
  console.log(option === "--forget" ? "Stopped, and the sample data is deleted." : "Stopped. The data stays for the next start.");
  process.exit(0);
} else console.log("bun tests/ux/demo.ts start | reseed [--many] | stop [--forget]");
