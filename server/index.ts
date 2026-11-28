import { SQL } from "bun";

const db = Bun.env.DATABASE_URL ? new SQL(Bun.env.DATABASE_URL) : undefined;
const dist = new URL("../dist/", import.meta.url);
const index = Bun.file(new URL("index.html", dist));

export async function health() {
  try {
    if (!db) throw new Error("DATABASE_URL is missing");
    await db`SELECT 1`;
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}

Bun.serve({
  hostname: Bun.env.HOST ?? "127.0.0.1",
  port: Number(Bun.env.PORT ?? "3000"),
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (path === "/api/health") return health();
    const asset = /^\/assets\/[a-zA-Z0-9_.-]+$/.test(path) ? Bun.file(new URL(`.${path}`, dist)) : undefined;
    if (asset && await asset.exists()) {
      return new Response(asset, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });
    }
    if (path === "/" && await index.exists()) {
      return new Response(index, { headers: { "Cache-Control": "no-cache" } });
    }
    return new Response(null, { status: 404 });
  },
});
