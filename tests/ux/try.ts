import { startFakes } from "./fakes";
import { admin, build, copyDatabase, migrate, startApp, startPostgres } from "./stack";
import { seed } from "./seed";
const root = process.argv[2]!;
const t0 = performance.now(); const lap = (s: string) => console.log(s, Math.round(performance.now() - t0));
const pg = await startPostgres(); lap("pg");
const fakes = startFakes(); build(root); lap("build");
await admin(pg, db => db.unsafe("CREATE DATABASE t0")); migrate(root, pg.url("t0")); lap("migrate");
const app = await startApp({ root, databaseUrl: pg.url("t0"), fakes: fakes.url }); lap("app");
await seed(app, fakes); lap("seed");
for (const c of (await app.api("/api/connections")).connections) {
  const o = await app.api(`/api/projects/${c.project}/overview`);
  console.log(c.project, o.latest?.translatableEntries, o.locales.map((l: any) => [l.locale, l.approved, l.draft, l.missing]), o.jobs.map((j: any) => [j.status, j.message, j.started_at]), o.connection.last_maintenance_status, o.connection.last_maintenance_summary);
}
await app.stop(); await copyDatabase(pg, "t1", "t0"); lap("copy"); fakes.stop(); pg.stop(); lap("done");
