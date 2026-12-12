import { SQL } from "bun";
import { createApi } from "./api";
import { makeTranslator, proxyOptions } from "./ai";
import { oauthConfig } from "./auth";
import { startMaintenanceScheduler, syncSelfCatalog } from "./maintenance";

const db = Bun.env.DATABASE_URL ? new SQL({ url: Bun.env.DATABASE_URL, maxLifetime: 60 }) : undefined;
const dist = new URL("../dist/", import.meta.url);
const index = Bun.file(new URL("index.html", dist));

const proxy = proxyOptions(Bun.env);
const auth = oauthConfig(Bun.env);
const resolveAiModel = db
  ? async () => {
      const [row] = await db`SELECT value FROM app_settings WHERE key = 'ai_model'`;
      return typeof row?.value === "string" && row.value.trim() ? row.value.trim() : undefined;
    }
  : undefined;
const translator = proxy && makeTranslator(proxy, fetch, resolveAiModel);
const api = createApi(db, Bun.env.SCHMAEH_ADMIN_TOKEN, translator, auth, proxy);
startMaintenanceScheduler(db, { auth, translate: translator });
void syncSelfCatalog(db, translator);

const server = Bun.serve({
  maxRequestBodySize: 8 * 1024 * 1024,
  hostname: Bun.env.HOST ?? "127.0.0.1",
  port: Number(Bun.env.PORT ?? "3000"),
  async fetch(request, activeServer) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/")) {
      activeServer.timeout(request, path.endsWith("/events") ? 0 : 60);
      return api(request, path);
    }
    if (path.startsWith("/v1/")) {
      const response = await api(request, path);
      response.headers.set("Access-Control-Allow-Origin", "*");
      return response;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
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

console.log(`Schmaeh listening on ${server.url}`);
