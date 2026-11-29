import type { SQL } from "bun";
import type { makeTranslator } from "./ai";
import {
  createLoginRedirect,
  getFederatedAccessToken,
  getSessionRecord,
  getSessionUser,
  handleOAuthCallback,
  logoutSession,
  type GitProvider,
  type OAuthProviderConfig,
  type SessionUser,
} from "./auth";
import { fetchRepoCatalog, listRepositories } from "./git";
import { inspectIcu, type IcuArgument } from "../packages/client/src/icu";
import { timingSafeEqual } from "node:crypto";
import { canonical, compatible, digest, localeTag, placeholders, record, safePart, slug, wellFormed, type Bundle, type Catalog, type Messages, type Release } from "../packages/client/src/protocol";

export const sha = (input: string) => new Bun.CryptoHasher("sha256").update(input).digest("hex");
const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const data = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function publicJson(request: Request, body: string, cache: string) {
  const etag = '"' + sha(body) + '"';
  const headers = {
    ETag: etag, "Cache-Control": cache, "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "ETag",
  };
  const matches = request.headers.get("If-None-Match")?.split(",")
    .some(value => value.trim() === "*" || value.trim().replace(/^W\//, "") === etag);
  return new Response(matches || request.method === "HEAD" ? null : body, { status: matches ? 304 : 200, headers });
}

function tag(input: unknown): string | undefined {
  if (typeof input !== "string" || input.length > 80) return;
  try { return localeTag(input); } catch { return; }
}

function text(input: unknown): input is string {
  return typeof input === "string" && input.length <= 16_384 && !input.includes("\0") && wellFormed(input);
}

function readCatalog(input: unknown): Catalog | undefined {
  if (!record(input) || input.v !== 1 || !record(input.entries)) return;
  const sourceLocale = tag(input.sourceLocale);
  const all = Object.entries(input.entries);
  if (!sourceLocale || sourceLocale !== input.sourceLocale || !all.length || all.length > 25_000) return;
  const entryKeys = new Set(Object.keys(input.entries));
  const entries: Catalog["entries"] = Object.create(null);
  for (const [key, entry] of all) {
    if (key.length > 512 || !key.split(".").every(safePart) || !record(entry)) return;
    const path = key.split(".");
    while (path.length > 1) {
      path.pop();
      if (entryKeys.has(path.join("."))) return;
    }
    if (entry.kind === "local" && Object.keys(entry).length === 1) entries[key] = { kind: "local" };
    else if (entry.kind === "icu" && Object.keys(entry).length === 3 && text(entry.source) &&
        Array.isArray(entry.args) && entry.args.length <= 32) {
      if (entry.args.some(arg => !record(arg) || Object.keys(arg).length !== 2 ||
          typeof arg.name !== "string" || (arg.type !== "string" && arg.type !== "number"))) return;
      const args = entry.args as IcuArgument[];
      try { inspectIcu(entry.source, args); } catch { return; }
      entries[key] = { kind: "icu", source: entry.source, args };
    }
    else if ((entry.kind === "text" || entry.kind === "template") && Object.keys(entry).length === 2 && text(entry.source)) {
      const hasArgs = placeholders(entry.source).length > 0;
      if (hasArgs !== (entry.kind === "template") || hasArgs && !compatible({ kind: "template", source: entry.source }, entry.source)) return;
      entries[key] = { kind: entry.kind, source: entry.source };
    } else return;
  }
  return { v: 1, sourceLocale, entries };
}

async function body(request: Request): Promise<unknown> {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return undefined;
  try { return await request.json(); } catch { return undefined; }
}

async function lookup(db: SQL, project: string, revision: string): Promise<Catalog | undefined> {
  const [row] = await db`SELECT data FROM catalogs WHERE project = ${project} AND digest = ${revision}`;
  return row?.data;
}

function entrySignature(catalog: Catalog, key: string) {
  return sha(canonical({ key, sourceLocale: catalog.sourceLocale, entry: catalog.entries[key] }));
}

export function createApi(
  db: SQL | undefined,
  adminToken: string | undefined,
  translate?: ReturnType<typeof makeTranslator>,
  auth?: OAuthProviderConfig,
) {
  function hasAdminToken(request: Request): boolean {
    if (!adminToken) return false;
    return timingSafeEqual(
      Buffer.from(sha(request.headers.get("Authorization") ?? "")),
      Buffer.from(sha(`Bearer ${adminToken}`)),
    );
  }

  async function authorize(request: Request): Promise<{ ok: true; user?: SessionUser; accessToken?: string } | { ok: false; response: Response }> {
    if (hasAdminToken(request)) return { ok: true };
    const session = await getSessionRecord(request, db, auth);
    if (session) return { ok: true, user: session.user, accessToken: session.accessToken };
    if (!adminToken && !auth) return { ok: false, response: fail("Admin API is disabled", 503) };
    return { ok: false, response: fail("Authentication required", 401) };
  }

  return async function api(request: Request, path: string): Promise<Response> {
    try {
      if (path === "/api/health") {
        if (request.method !== "GET" && request.method !== "HEAD") return fail("Method not allowed", 405);
        if (!db) return fail("PostgreSQL unavailable", 503);
        await db`SELECT 1`;
        return data({ status: "ok" });
      }

      if (path === "/api/auth/config") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const user = await getSessionUser(request, db, auth);
        return data({
          enabled: Boolean(auth),
          providerId: auth?.id,
          providerName: auth?.name,
          issuer: auth?.issuer,
          giteaUrl: auth?.giteaUrl ?? "https://gitea.quickme.at",
          user: user ?? null,
        });
      }

      if (path === "/api/auth/login") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        if (!auth) return fail("OAuth provider is not configured", 503);
        return await createLoginRedirect(request, auth);
      }

      if (path === "/api/auth/callback") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        if (!auth) return fail("OAuth provider is not configured", 503);
        if (!db) return fail("PostgreSQL unavailable", 503);
        return await handleOAuthCallback(request, db, auth);
      }

      if (path === "/api/auth/logout") {
        if (request.method !== "POST") return fail("Method not allowed", 405);
        return await logoutSession(request, db, auth);
      }

      if (path === "/api/git/repos") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        const url = new URL(request.url);
        const provider = url.searchParams.get("provider");
        if (provider !== "gitea" && provider !== "github") return fail("Choose gitea or github");
        const linked = access.user?.linkedAccounts?.[provider as GitProvider];
        const host = (url.searchParams.get("host")?.trim() || linked?.host ||
          (provider === "github" ? "https://github.com" : auth?.giteaUrl ?? "https://gitea.quickme.at"));
        const username = url.searchParams.get("owner")?.trim() || linked?.username || access.user?.username;
        const headerToken = request.headers.get("X-Git-Token")?.trim() || undefined;
        let token = headerToken;
        let tokenSource: "header" | "vault" | "public" = headerToken ? "header" : "public";
        if (!token && access.accessToken && linked?.target) {
          const vaultToken = await getFederatedAccessToken(auth, access.accessToken, linked.target);
          if (vaultToken) {
            token = vaultToken;
            tokenSource = "vault";
          }
        }
        try {
          const repos = await listRepositories({ provider, host, username, token });
          return data({ provider, host, username: username ?? null, tokenSource, repos });
        } catch (err) {
          return fail(err instanceof Error ? err.message : "Could not load repositories", 502);
        }
      }

      if (path === "/api/connections") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const rows = await db`SELECT project, provider, host, owner, repo, branch, catalog_path,
          default_channel, default_locale, linked_user_id, linked_username, updated_at
          FROM project_connections ORDER BY updated_at DESC, project ASC`;
        return data({ connections: rows });
      }

      const syncMatch = /^\/api\/connections\/([^/]+)\/sync$/.exec(path);
      if (syncMatch) {
        if (request.method !== "POST") return fail("Method not allowed", 405);
        const project = decodeURIComponent(syncMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const [conn] = await db`SELECT project, provider, host, owner, repo, branch, catalog_path
          FROM project_connections WHERE project = ${project}`;
        if (!conn) return fail("Project connection not found", 404);
        const provider = conn.provider as GitProvider;
        const linked = access.user?.linkedAccounts?.[provider];
        let token = request.headers.get("X-Git-Token")?.trim() || undefined;
        if (!token && access.accessToken && linked?.target) {
          token = await getFederatedAccessToken(auth, access.accessToken, linked.target);
        }
        try {
          const { catalog: fetched, commit, path: foundPath } = await fetchRepoCatalog({
            provider,
            host: conn.host,
            owner: conn.owner,
            repo: conn.repo,
            branch: conn.branch,
            catalogPath: conn.catalog_path || undefined,
            token,
          });
          const valid = readCatalog(fetched);
          if (!valid) return fail("Repository catalog file is not a valid catalog", 422);
          const serialized = canonical(valid);
          const id = sha(serialized);
          await db.begin(async tx => {
            await tx`INSERT INTO catalogs (project, digest, data) VALUES (${project}, ${id}, ${serialized}::text::jsonb)
              ON CONFLICT DO NOTHING`;
            await tx`INSERT INTO catalog_commits (project, catalog, git_commit) VALUES (${project}, ${id}, ${commit})
              ON CONFLICT DO NOTHING`;
          });
          return data({ catalog: id, entries: Object.keys(valid.entries).length, commit, path: foundPath });
        } catch (err) {
          return fail(err instanceof Error ? err.message : "Could not sync catalog from repository", 502);
        }
      }

      const latestMatch = /^\/api\/projects\/([^/]+)\/latest$/.exec(path);
      if (latestMatch) {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const project = decodeURIComponent(latestMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const [row] = await db`SELECT catalog FROM catalog_commits WHERE project = ${project} ORDER BY imported_at DESC LIMIT 1`;
        if (row?.catalog) return data({ catalog: row.catalog });
        const [fallback] = await db`SELECT digest AS catalog FROM catalogs WHERE project = ${project} LIMIT 1`;
        return fallback?.catalog ? data({ catalog: fallback.catalog }) : notFound();
      }

      const connectionMatch = /^\/api\/connections\/([^/]+)$/.exec(path);
      if (connectionMatch) {
        const project = decodeURIComponent(connectionMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);

        if (request.method === "DELETE") {
          await db`DELETE FROM project_connections WHERE project = ${project}`;
          return data({ deleted: project });
        }
        if (request.method === "PUT") {
          const value = await body(request);
          if (!record(value)) return fail("Expected connection details");
          const provider = value.provider;
          if (provider !== "gitea" && provider !== "github") return fail("Provider must be gitea or github");
          const host = typeof value.host === "string" ? value.host.trim().replace(/\/+$/, "") : "";
          const owner = typeof value.owner === "string" ? value.owner.trim() : "";
          const repo = typeof value.repo === "string" ? value.repo.trim() : "";
          const branch = typeof value.branch === "string" && value.branch.trim() ? value.branch.trim() : "main";
          const catalogPath = typeof value.catalogPath === "string" ? value.catalogPath.trim() : "";
          const defaultChannel = typeof value.defaultChannel === "string" && slug.test(value.defaultChannel.trim())
            ? value.defaultChannel.trim() : "stable";
          const defaultLocale = typeof value.defaultLocale === "string" && tag(value.defaultLocale.trim())
            ? tag(value.defaultLocale.trim())! : "de-AT";
          if (!host || !owner || !repo) return fail("Host, owner, and repository are required");
          const linked = access.user?.linkedAccounts?.[provider];
          const linkedUserId = linked?.userId ?? null;
          const linkedUsername = (typeof value.linkedUsername === "string" && value.linkedUsername.trim())
            ? value.linkedUsername.trim() : (linked?.username ?? null);
          const createdBy = access.user?.sub ?? null;

          const [saved] = await db`INSERT INTO project_connections (
              project, provider, host, owner, repo, branch, catalog_path,
              default_channel, default_locale, linked_user_id, linked_username, created_by, updated_at
            ) VALUES (
              ${project}, ${provider}, ${host}, ${owner}, ${repo}, ${branch}, ${catalogPath},
              ${defaultChannel}, ${defaultLocale}, ${linkedUserId}, ${linkedUsername}, ${createdBy}, now()
            )
            ON CONFLICT (project) DO UPDATE SET
              provider = excluded.provider,
              host = excluded.host,
              owner = excluded.owner,
              repo = excluded.repo,
              branch = excluded.branch,
              catalog_path = excluded.catalog_path,
              default_channel = excluded.default_channel,
              default_locale = excluded.default_locale,
              linked_user_id = excluded.linked_user_id,
              linked_username = excluded.linked_username,
              updated_at = now()
            RETURNING project, provider, host, owner, repo, branch, catalog_path,
              default_channel, default_locale, linked_user_id, linked_username, updated_at`;
          return data({ connection: saved });
        }
        return fail("Method not allowed", 405);
      }

      const delivery = /^\/v1\/projects\/([^/]+)\/channels\/([^/]+)\/catalogs\/([^/]+)\/(release\.json|locales\/([^/]+)\/([^/]+)\.json)$/.exec(path);
      if (delivery) {
        const [, project, channel, catalog, resource, locale, revision] = delivery as unknown as [
          string, string, string, string, string, string | undefined, string | undefined,
        ];
        if (!slug.test(project) || !slug.test(channel) || !digest.test(catalog)) return notFound();
        if (request.method !== "GET" && request.method !== "HEAD") return fail("Method not allowed", 405);
        if (!db) return fail("PostgreSQL unavailable", 503);
        if (resource === "release.json") {
          const rows = await db`SELECT locale, digest FROM releases
            WHERE project = ${project} AND channel = ${channel} AND catalog = ${catalog}`;
          if (!rows.length) return notFound();
          const release: Release = { v: 1, catalog, bundles: Object.fromEntries(rows.map((row: { locale: string; digest: string }) => [row.locale, row.digest])) };
          return publicJson(request, canonical(release), "public, max-age=60, must-revalidate");
        }
        if (!locale || tag(locale) !== locale || !revision || !digest.test(revision)) return notFound();
        const [row] = await db`SELECT body FROM bundles WHERE project = ${project} AND channel = ${channel}
          AND catalog = ${catalog} AND locale = ${locale} AND digest = ${revision}`;
        return row ? publicJson(request, row.body, "public, max-age=31536000, immutable") : notFound();
      }

      const admin = /^\/api\/projects\/([^/]+)\/catalogs(?:\/([^/]+)(?:\/(drafts|publish|generate)(?:\/([^/]+))?)?)?$/.exec(path);
      if (!admin) return notFound();
      const [, project, revision, action, locale] = admin as unknown as [
        string, string, string | undefined, string | undefined, string | undefined,
      ];
      if (!slug.test(project) || revision && !digest.test(revision)) return notFound();
      const access = await authorize(request);
      if (!access.ok) return access.response;
      if (!db) return fail("PostgreSQL unavailable", 503);

      if (!revision && request.method === "POST") {
        const value = await body(request);
        if (!record(value)) return fail("Expected a catalog and gitCommit");
        const gitCommit = value.gitCommit;
        if (typeof gitCommit !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gitCommit)) return fail("Invalid Git commit");
        const catalog = readCatalog(value.catalog);
        if (!catalog) return fail("Invalid v1 catalog");
        const serialized = canonical(catalog);
        const id = sha(serialized);
        await db.begin(async tx => {
          await tx`INSERT INTO catalogs (project, digest, data) VALUES (${project}, ${id}, ${serialized}::text::jsonb)
            ON CONFLICT DO NOTHING`;
          await tx`INSERT INTO catalog_commits (project, catalog, git_commit) VALUES (${project}, ${id}, ${gitCommit})
            ON CONFLICT DO NOTHING`;
        });
        return data({ catalog: id, entries: Object.keys(catalog.entries).length }, 201);
      }

      if (!revision) return fail("Method not allowed", 405);
      const catalog = await lookup(db, project, revision);
      if (!catalog) return notFound();
      if (!action && request.method === "GET") return data(catalog);
      if (!locale || tag(locale) !== locale || locale === catalog.sourceLocale) return fail("Use a canonical target locale");

      if (action === "drafts" && request.method === "GET") {
        const rows = await db`SELECT key, value, reviewed FROM drafts
          WHERE project = ${project} AND catalog = ${revision} AND locale = ${locale} ORDER BY key`;
        return data({ drafts: rows });
      }

      if (action === "drafts" && request.method === "PUT") {
        const value = await body(request);
        if (!record(value) || !record(value.messages) || typeof value.reviewed !== "boolean") {
          return fail("Expected messages and a reviewed flag");
        }
        const reviewed = value.reviewed;
        const entries = Object.entries(value.messages);
        if (!entries.length || entries.length > 500) return fail("Provide 1 to 500 messages");
        const rows = [];
        for (const [key, message] of entries) {
          const source = Object.hasOwn(catalog.entries, key) ? catalog.entries[key] : undefined;
          if (!source || !text(message) || !compatible(source, message)) return fail(`Invalid translation for ${key}`);
          rows.push({ project, catalog: revision, locale, key,
            source_signature: entrySignature(catalog, key), value: message, reviewed });
        }
        await db`INSERT INTO drafts ${db(rows)} ON CONFLICT (project, catalog, locale, key)
          DO UPDATE SET value = excluded.value, reviewed = excluded.reviewed`;
        return data({ saved: rows.length });
      }

      if (action === "generate" && request.method === "POST") {
        const value = await body(request);
        if (!record(value) || !Array.isArray(value.keys) || !value.keys.length || value.keys.length > 32 ||
            value.keys.some(key => typeof key !== "string" || !Object.hasOwn(catalog.entries, key) ||
              catalog.entries[key]?.kind === "local")) return fail("Choose 1 to 32 translatable keys");
        const requested: string[] = [...new Set<string>(value.keys)];
        const existing = new Set((await db`SELECT key FROM drafts WHERE project = ${project} AND catalog = ${revision}
          AND locale = ${locale} AND key = ANY(${requested}::text[])`).map((row: { key: string }) => row.key));
        const pending = requested.filter(key => !existing.has(key));
        const signatures = pending.map(key => entrySignature(catalog, key));
        const memory = pending.length ? await db`SELECT DISTINCT ON (key) key, value FROM drafts
          WHERE project = ${project} AND locale = ${locale} AND reviewed AND source_signature = ANY(${signatures}::text[])
          ORDER BY key, catalog` : [];
        const reused: Messages = Object.fromEntries(memory.map((row: { key: string; value: string }) => [row.key, row.value]));
        const novel = pending.filter(key => !Object.hasOwn(reused, key));
        const inputs = novel.map(key => {
          const entry = catalog.entries[key]!;
          if (entry.kind === "local") throw new Error("Unexpected local function");
          return entry.kind === "icu"
            ? { key, source: entry.source, format: "icu" as const, args: entry.args }
            : { key, source: entry.source, format: entry.kind, placeholders: placeholders(entry.source) };
        });
        if (inputs.reduce((total, entry) => total + entry.key.length + entry.source.length, 0) > 20_000) {
          return fail("Batch is too large; choose fewer keys");
        }
        const candidates: Record<string, unknown> = { ...reused };
        let inferenceError: string | undefined;
        if (inputs.length) {
          if (!translate) inferenceError = "Configure CLIProxyAPI URL, inference API key and model to generate new translations";
          else {
            try {
              Object.assign(candidates, Object.fromEntries(Object.entries(await translate(catalog.sourceLocale, locale, inputs))
                .filter(([key]) => novel.includes(key))));
            } catch { inferenceError = "CLIProxyAPI could not generate this batch"; }
          }
        }
        const rows = pending.flatMap(key => {
          const candidate = candidates[key];
          return text(candidate) && compatible(catalog.entries[key]!, candidate)
            ? [{ project, catalog: revision, locale, key, source_signature: entrySignature(catalog, key), value: candidate, reviewed: false }]
            : [];
        });
        const saved: { key: string }[] = rows.length ? await db`INSERT INTO drafts ${db(rows)} ON CONFLICT DO NOTHING RETURNING key` : [];
        return data({
          saved: saved.map(row => row.key),
          skipped: [...existing],
          rejected: pending.filter(key => !saved.some(row => row.key === key)),
          reused: saved.filter(row => Object.hasOwn(reused, row.key)).length,
          ...(inferenceError ? { error: inferenceError } : {}),
        }, !saved.length && inferenceError ? 502 : 200);
      }

      if (action === "publish" && request.method === "POST") {
        const value = await body(request);
        if (!record(value) || typeof value.channel !== "string" || !slug.test(value.channel)) return fail("Expected a channel");
        const channel = value.channel;
        const inheritFrom = value.inheritFrom;
        if (inheritFrom !== undefined && (typeof inheritFrom !== "string" || !digest.test(inheritFrom) || inheritFrom === revision)) {
          return fail("inheritFrom must be a different catalog digest");
        }
        const previous = inheritFrom ? await lookup(db, project, inheritFrom) : undefined;
        if (inheritFrom && !previous) return fail("Previous catalog not found", 404);
        return await db.begin(async tx => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([project, channel, revision, locale])}::text, 0))`;
          const approved = await tx`SELECT key, value FROM drafts
            WHERE project = ${project} AND catalog = ${revision} AND locale = ${locale} AND reviewed`;
          const messages: Messages = Object.create(null);
          const carried = new Set<string>();
          async function releasedMessages(sourceCatalog: string) {
            const [released] = await tx`SELECT b.body FROM bundles b JOIN releases r
              USING (project, channel, catalog, locale, digest)
              WHERE project = ${project} AND channel = ${channel} AND catalog = ${sourceCatalog} AND locale = ${locale}`;
            return released ? (JSON.parse(released.body) as Bundle).messages : undefined;
          }
          if (previous && inheritFrom) {
            const prior = await releasedMessages(inheritFrom);
            if (!prior) return fail("Previous catalog has no release on this channel for this locale", 409);
            for (const [key, translated] of Object.entries(prior)) {
              const entry = Object.hasOwn(catalog.entries, key) ? catalog.entries[key] : undefined;
              if (entry && Object.hasOwn(previous.entries, key) &&
                  entrySignature(catalog, key) === entrySignature(previous, key) && compatible(entry, translated)) {
                messages[key] = translated;
                carried.add(key);
              }
            }
          }
          const current = await releasedMessages(revision);
          for (const [key, translated] of Object.entries(current ?? {})) {
            messages[key] = translated;
            carried.delete(key);
          }
          for (const { key, value: translated } of approved as { key: string; value: string }[]) {
            messages[key] = translated;
            carried.delete(key);
          }
          const count = Object.keys(messages).length;
          if (!count) return fail("No reviewed translations to publish", 409);
          const bundle: Bundle = { v: 1, catalog: revision, locale, messages };
          const serialized = canonical(bundle);
          const bundleId = sha(serialized);
          await tx`INSERT INTO bundles (project, channel, catalog, locale, digest, body)
            VALUES (${project}, ${channel}, ${revision}, ${locale}, ${bundleId}, ${serialized}) ON CONFLICT DO NOTHING`;
          await tx`INSERT INTO releases (project, channel, catalog, locale, digest)
            VALUES (${project}, ${channel}, ${revision}, ${locale}, ${bundleId})
            ON CONFLICT (project, channel, catalog, locale) DO UPDATE SET digest = excluded.digest`;
          return data({ bundle: bundleId, published: count, inherited: carried.size }, 201);
        });
      }
      return fail("Method not allowed", 405);
    } catch (error) {
      if (path !== "/api/health") console.error("API request failed:", error instanceof Error ? error.name : "unknown error");
      return fail("PostgreSQL or API unavailable", 503);
    }
  };
}
