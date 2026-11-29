import { SQL } from "bun";

if (!Bun.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const db = new SQL(Bun.env.DATABASE_URL);
try {
  const migration = await Bun.file(new URL("schema.sql", import.meta.url)).text();
  await db.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('schmaeh/schema', 0))`;
    await tx.unsafe(migration).simple();
  });
  console.log("PostgreSQL schema is ready.");
} finally {
  await db.close();
}
