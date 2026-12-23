import { SQL } from "bun";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const db = new SQL(Bun.env.DATABASE_URL);
try {
  const migration = await Bun.file(new URL("schema.sql", import.meta.url)).text();
  // The server before this one is still at work, and maybe a backup. Whoever holds a table this waits for may in turn wait for one
  // it has locked. So it lets go of everything before PostgreSQL looks for a deadlock (after a second) and picks somebody's save to end.
  for (const end = Date.now() + 60_000; ; await Bun.sleep(100 + Math.random() * 400)) {
    try {
      await db.begin(async (tx) => {
        await tx`SET LOCAL lock_timeout = '300ms'`;
        await tx`SELECT pg_advisory_xact_lock(hashtextextended('schmaeh/schema', 0))`;
        await tx.unsafe(migration).simple();
      });
      break;
    } catch (err) {
      const busy = err instanceof SQL.PostgresError && ["55P03", "40P01"].includes(err.errno ?? "");
      if (!busy || Date.now() > end) throw err;
    }
  }
  console.log("PostgreSQL schema is ready.");
} finally {
  await db.close();
}
