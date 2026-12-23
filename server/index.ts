import { SQL } from "bun";
import { createApi } from "./api";
import { proxyOptions } from "./ai";
import { oauthConfig } from "./auth";
import { bucket, Icons } from "./icons";
import { handOver, startMaintenanceScheduler, syncSelfCatalog } from "./maintenance";
import { AccountSettings, SecretBox } from "./settings";

const db = Bun.env.DATABASE_URL ? new SQL({ url: Bun.env.DATABASE_URL, maxLifetime: 60 }) : undefined;
const dist = new URL("../dist/", import.meta.url);
const index = Bun.file(new URL("index.html", dist));

const proxy = proxyOptions(Bun.env);
const auth = oauthConfig(Bun.env);
// Each user's AI proxy, key and model come from their account settings; CLIPROXY_* is the default.
const account = new AccountSettings(db, proxy, SecretBox.fromEnv(Bun.env));
const translatorFor = (subject: string | undefined) => account.translatorFor(subject);
const icons = db && new Icons(db, bucket(Bun.env), auth);
const api = createApi(db, Bun.env.SCHMAEH_ADMIN_TOKEN, account, auth, account, icons);
startMaintenanceScheduler(db, { auth, icons, translatorFor });
void account.translatorFor(undefined).then(translate => syncSelfCatalog(db, translate, Bun.env.SCHMAEH_COMMIT));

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
    // Every other address without a file name is a page of the app, which reads the address itself.
    if (!/\.[a-zA-Z0-9]+$/.test(path) && !path.startsWith("/assets/") && await index.exists()) {
      return new Response(index, { headers: { "Cache-Control": "no-cache" } });
    }
    return new Response(null, { status: 404 });
  },
});

console.log(`Schmaeh listening on ${server.url}`);

// A new version replaces this one. Kubernetes waits 30 seconds, and all this takes 21 at most. Requests under way finish; an open event stream would never.
process.once("SIGTERM", async () => {
  const leave = async (patience: number) => {
    if (db) await handOver(db, patience).catch(err => console.error("Could not hand over agents:", err instanceof Error ? err.message : err));
  };
  await leave(8_000);
  await Promise.race([server.stop(), Bun.sleep(10_000)]);
  // The last requests may have started an agent.
  await leave(3_000);
  process.exit(0);
});
