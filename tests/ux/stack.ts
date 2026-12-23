/** A throwaway Postgres, and app servers on copies of a seeded database. */
import { SQL } from "bun";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { bucketName, people } from "./fakes";

export const repoRoot = resolve(import.meta.dir, "../..");
const secret = "ux-session-secret-0123456789";
const adminToken = "ux-admin-token-0123456789";

export async function freePort(): Promise<number> {
  return await new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

function run(command: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}) {
  const result = Bun.spawnSync(command, { ...options, env: { ...process.env, ...options.env }, stdout: "pipe", stderr: "pipe" });
  if (!result.success) throw new Error(`${command.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.toString();
}

/** A path in the Nix store that has [file]; the packages come from nixpkgs, nothing is installed. */
export function nixpkgs(attribute: string, file: string): string {
  const paths = run(["nix", "build", "--no-link", "--print-out-paths", `nixpkgs#${attribute}`]).trim().split("\n");
  const found = paths.find(path => existsSync(join(path, file)));
  if (!found) throw new Error(`${attribute} has no ${file}`);
  return found;
}

export type Postgres = { url: (database: string) => string; dir: string; stop: () => void };

/** [dir] keeps the data between runs; without it the cluster lives in a temporary directory. */
export async function startPostgres(options: { dir?: string; port?: number } = {}): Promise<Postgres> {
  const bin = join(nixpkgs("postgresql", "bin/initdb"), "bin");
  const dir = options.dir ?? mkdtempSync("/tmp/schmaeh-ux-");
  const data = join(dir, "pg");
  const port = options.port ?? await freePort();
  if (!existsSync(data)) {
    mkdirSync(dir, { recursive: true });
    run([join(bin, "initdb"), "-D", data, "-U", "ux", "--auth=trust", "--encoding=UTF8", "--locale=C", "--no-sync"]);
  }
  const up = existsSync(join(data, "postmaster.pid")) && Bun.spawnSync([join(bin, "pg_ctl"), "-D", data, "status"], { stdout: "ignore", stderr: "ignore" }).success;
  if (!up) run([join(bin, "pg_ctl"), "-D", data, "-w", "-l", join(dir, "pg.log"), "-o",
    `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off -c max_connections=200`, "start"]);
  let running = true;
  const stop = () => {
    if (!running) return;
    running = false;
    run([join(bin, "pg_ctl"), "-D", data, "-m", "immediate", "stop"]);
    if (!options.dir) rmSync(dir, { recursive: true, force: true });
  };
  // A script that fails must not leave Postgres running; a cluster with its own [dir] is meant to stay.
  if (!options.dir) process.on("exit", stop);
  return {
    dir,
    url: database => `postgres://ux@127.0.0.1:${port}/${database}`,
    stop,
  };
}

export async function admin<T>(pg: Postgres, task: (db: SQL) => Promise<T>, database = "postgres"): Promise<T> {
  const db = new SQL({ url: pg.url(database), max: 1 });
  try { return await task(db); } finally { await db.close(); }
}

/** Replaces [name] with a copy of [template]. */
export async function copyDatabase(pg: Postgres, name: string, template: string) {
  await admin(pg, async db => {
    await db.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await db.unsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
  });
}

export type App = {
  url: string;
  databaseUrl: string;
  /** Calls the API as [person], or with the admin token. */
  api: (path: string, method?: string, body?: unknown, person?: string) => Promise<any>;
  stop: () => Promise<void>;
};

const builds = new Set<string>();
export function build(root: string) {
  if (builds.has(root)) return;
  builds.add(root);
  const newest = (dir: string) => Math.max(...[...new Bun.Glob("**/*").scanSync(join(root, dir))].map(file => statSync(join(root, dir, file)).mtimeMs));
  const built = join(root, "dist/index.html");
  // Scripts that run at the same time would otherwise write the same directory.
  if (existsSync(built) && statSync(built).mtimeMs > Math.max(newest("src"), newest("shared"), newest("packages/client/src"), statSync(join(root, "index.html")).mtimeMs)) return;
  run(["bun", "run", "build"], { cwd: root });
}

export function migrate(root: string, databaseUrl: string) {
  run(["bun", "server/migrate.ts"], { cwd: root, env: { DATABASE_URL: databaseUrl } });
}

export function serverEnv(databaseUrl: string, fakes: string, port: number) {
  return {
    ...process.env, NODE_ENV: "production",
    DATABASE_URL: databaseUrl, HOST: "127.0.0.1", PORT: String(port), SCHMAEH_ADMIN_TOKEN: adminToken,
    OAUTH_PROVIDER: "", OAUTH_ISSUER: `${fakes}/oidc`, OAUTH_CLIENT_ID: "ux", OAUTH_CLIENT_SECRET: "ux", OAUTH_PROVIDER_NAME: "Quickme",
    OAUTH_SESSION_SECRET: secret, GITEA_URL: fakes, QUICKME_LOGTO_CLIENT_ID: "", LOGTO_M2M_CLIENT_ID: "",
    S3_BUCKET: bucketName, S3_ENDPOINT: fakes, S3_REGION: "local", S3_ACCESS_KEY_ID: "ux", S3_SECRET_ACCESS_KEY: "ux",
    CLIPROXY_URL: fakes, CLIPROXY_API_KEY: "ux", CLIPROXY_MODEL: "schmaeh-klein", UX_FAKES: fakes, SCHMAEH_COMMIT: "",
  };
}

export async function startApp(options: { root: string; databaseUrl: string; fakes: string; port?: number; log?: string }): Promise<App> {
  build(options.root);
  const port = options.port ?? await freePort();
  const child = Bun.spawn(["bun", "--preload", join(import.meta.dir, "offline.ts"), "server/index.ts"], {
    cwd: options.root, env: serverEnv(options.databaseUrl, options.fakes, port),
    stdout: "ignore", stderr: options.log ? Bun.file(options.log) : "ignore",
  });
  process.on("exit", () => child.kill());
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/api/health`).then(r => r.ok, () => false)) break;
    if (i > 150 || child.exitCode !== null) throw new Error("The app server did not start");
    await Bun.sleep(40);
  }
  return {
    url,
    databaseUrl: options.databaseUrl,
    async api(path, method = "GET", body, person) {
      const response = await fetch(url + path, {
        method,
        headers: { "Content-Type": "application/json", ...(person ? { Cookie: cookieFor(person) } : { Authorization: `Bearer ${adminToken}` }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    },
    async stop() { child.kill(); await child.exited; },
  };
}

/** The seeded session of a person, as scripts/smoke.ts does it. */
export function cookieFor(person: string): string {
  const id = `session-${person}`;
  return `schmaeh_session=${id}.${createHmac("sha256", secret).update(id).digest("base64url")}`;
}

export async function addSession(db: SQL, person: string, gitea: string) {
  const { username, name, email } = people[person]!;
  const profile = {
    sub: `user-${person}`, name, email, username, provider: "oidc",
    linkedAccounts: { gitea: { provider: "gitea", target: "gitea", userId: username, username, name, host: gitea } },
    _accessToken: `access-${person}`, _refreshToken: `refresh-${person}`, _accessTokenExpiresAt: Date.now() + 30 * 86_400_000,
  };
  await db`INSERT INTO sessions (id, subject, provider, profile, expires_at)
    VALUES (${`session-${person}`}, ${profile.sub}, 'oidc', ${JSON.stringify(profile)}::text::jsonb, now() + interval '30 days')
    ON CONFLICT (id) DO UPDATE SET profile = excluded.profile, expires_at = excluded.expires_at`;
}
