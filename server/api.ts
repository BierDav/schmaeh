import type { SQL } from "bun";
import type { AccountSettings, Translator } from "./settings";
import {
  createLoginRedirect,
  getFederatedAccessToken,
  getSessionRecord,
  handleOAuthCallback,
  logoutSession,
  type GitProvider,
  type OAuthProviderConfig,
  type SessionRecord,
  type SessionUser,
} from "./auth";
import { createApiToken, getTokenSession, listApiTokens, revokeApiToken, withinProjects } from "./tokens";
import { fetchRepoCatalog, isUsageNote, listRepositories } from "./git";
import type { Icons } from "./icons";
import { emitProjectEvent, EVERY_PROJECT, subscribeProjectEvents } from "./events";
import { cancelTranslationJob, carryOver, carryOverAll, runProjectMaintenance, translateLocaleRemaining } from "./maintenance";
import { aiProblem, NO_AI, problemOf } from "./problems";
import {
  channelOf, checkTexts, contextOf, entrySignature, importCatalog, inParts, isValidText as text, latestCatalogId, listTexts, loadCatalog, loadVoice, lockLanguage, previewVoice, publishLocaleBundle, recheckTexts,
  release, searchTexts, sha, snapshotBundles, sortAnswers, stampVoice, suggest, textHistory, together, translationInput, unchangedMessages, undo, writeTexts, type Voice, type Writer,
} from "./texts";
import { push, reasonFor } from "./push";
import { createPreset, listPresets, readSamples, removePreset, updatePreset, writeSamples, type PresetInput } from "./presets";
import { noteLanguage, putAside, readWorkspace } from "./workspace";
import { inspectIcu, type IcuArgument } from "../packages/client/src/icu";
import { placeOf } from "../shared/texts";
import { timingSafeEqual } from "node:crypto";
import { canonical, compatible, digest, localeTag, placeholders, record, safePart, slug, wellFormed, type Bundle, type Catalog, type Messages, type Release, type Snapshot } from "../packages/client/src/protocol";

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

export { sha };

export function readCatalog(input: unknown): Catalog | undefined {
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
    if ("context" in entry && !isUsageNote(entry.context)) return;
    const note = typeof entry.context === "string" ? { context: entry.context } : {};
    const fields = Object.keys(entry).length - Object.keys(note).length;
    if (entry.kind === "local" && Object.keys(entry).length === 1) entries[key] = { kind: "local" };
    else if (entry.kind === "icu" && fields === 3 && text(entry.source) &&
        Array.isArray(entry.args) && entry.args.length <= 32) {
      if (entry.args.some(arg => !record(arg) || Object.keys(arg).length !== 2 ||
          typeof arg.name !== "string" || (arg.type !== "string" && arg.type !== "number"))) return;
      const args = entry.args as IcuArgument[];
      try { inspectIcu(entry.source, args); } catch { return; }
      entries[key] = { kind: "icu", source: entry.source, args, ...note };
    }
    else if ((entry.kind === "text" || entry.kind === "template") && fields === 2 && text(entry.source)) {
      const hasArgs = placeholders(entry.source).length > 0;
      if (hasArgs !== (entry.kind === "template") || hasArgs && !compatible({ kind: "template", source: entry.source }, entry.source)) return;
      entries[key] = { kind: entry.kind, source: entry.source, ...note };
    } else return;
  }
  return { v: 1, sourceLocale, entries };
}

const isCommit = (input: unknown): input is string => typeof input === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input);

/** The latest catalog, and those of branches that may still be merged: their new texts are not unused. */
const inUse = (db: SQL, project: string, latest: string) => db`project = ${project} AND (digest = ${latest} OR digest IN (
  SELECT catalog FROM catalog_commits WHERE project = ${project} GROUP BY catalog HAVING bool_and(branch) AND max(imported_at) > now() - interval '90 days'))`;

async function body(request: Request): Promise<unknown> {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return undefined;
  try { return await request.json(); } catch { return undefined; }
}

/** A glossary as people send it, without empty or overlong terms. */
function readGlossary(input: Record<string, unknown>): Record<string, string> {
  const glossary: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === "string" && k.trim() && v.trim()) glossary[k.trim().slice(0, 120)] = v.trim().slice(0, 240);
  }
  return glossary;
}

export function createApi(
  db: SQL | undefined,
  adminToken: string | undefined,
  /** Builds the AI translator for the user who triggers a job (the server default without a user). */
  ai?: { translatorFor(subject: string | undefined): Promise<Translator | undefined> },
  auth?: OAuthProviderConfig,
  account?: AccountSettings,
  icons?: Icons,
) {
  const translatorFor = async (subject: string | undefined) => ai?.translatorFor(subject);

  function hasAdminToken(request: Request): boolean {
    if (!adminToken) return false;
    return timingSafeEqual(
      Buffer.from(sha(request.headers.get("Authorization") ?? "")),
      Buffer.from(sha(`Bearer ${adminToken}`)),
    );
  }

  async function authorize(request: Request): Promise<{ ok: true; user?: SessionUser; session?: SessionRecord; apiToken?: true } | { ok: false; response: Response }> {
    if (hasAdminToken(request)) return { ok: true };
    const byToken = await getTokenSession(request, db);
    if (byToken?.projects && !withinProjects(byToken.projects, new URL(request.url).pathname)) return { ok: false, response: fail(`This token only works for ${byToken.projects.join(", ")}`, 403) };
    if (byToken) return { ok: true, user: byToken.user, session: byToken, apiToken: true };
    const session = await getSessionRecord(request, db, auth);
    if (session) return { ok: true, user: session.user, session };
    if (!adminToken && !auth) return { ok: false, response: fail("Admin API is disabled", 503) };
    return { ok: false, response: fail("Authentication required", 401) };
  }

  /** Who gets the credit for a text. Whoever uses a token may be a person or their agent, so it is called what it is. */
  function writerOf(access: { user?: SessionUser; apiToken?: true }): Writer {
    const { user, apiToken } = access;
    return { origin: user && !apiToken ? "human" : "cli", author: user ? user.name || user.username || user.email || null : null };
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
        const session = await getTokenSession(request, db) ?? await getSessionRecord(request, db, auth);
        // A token for some projects says nothing about the account it belongs to.
        const user = session?.projects ? undefined : session?.user;
        return data({
          enabled: Boolean(auth),
          providerId: auth?.id,
          providerName: auth?.name,
          issuer: auth?.issuer,
          giteaUrl: auth?.giteaUrl ?? "",
          user: user ?? null,
          uiLocale: user && account ? (await account.load(user.sub).catch(() => undefined))?.uiLocale || undefined : undefined,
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

      if (path === "/api/account/settings") {
        const access = await authorize(request);
        if (!access.ok) return access.response;
        const subject = access.user?.sub;
        if (!subject) return fail("Sign in to use account settings", 403);
        if (!db || !account) return fail("PostgreSQL unavailable", 503);
        if (request.method === "PUT") {
          const value = await body(request);
          if (!record(value)) return fail("Expected account settings");
          const optional = (input: unknown) => (typeof input === "string" ? input : undefined);
          try {
            await account.update(subject, {
              uiLocale: optional(value.uiLocale),
              ai: { baseUrl: optional(value.aiBaseUrl), apiKey: optional(value.aiApiKey), model: optional(value.aiModel) },
            }, tag);
          } catch (err) {
            return fail(err instanceof Error ? err.message : "Invalid account settings");
          }
        } else if (request.method !== "GET") {
          return fail("Method not allowed", 405);
        }
        return data({ user: access.user, ...await account.view(subject) });
      }

      if (path === "/api/account/models") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        const subject = access.user?.sub;
        if (!subject) return fail("Sign in to use account settings", 403);
        if (!db || !account) return fail("PostgreSQL unavailable", 503);
        return data({ models: await account.models(subject) });
      }

      const tokenMatch = /^\/api\/account\/tokens(?:\/([^/]+))?$/.exec(path);
      if (tokenMatch) {
        const id = tokenMatch[1] ? decodeURIComponent(tokenMatch[1]) : undefined;
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!access.user) return fail("Sign in to manage API tokens", 403);
        if (!db) return fail("PostgreSQL unavailable", 503);
        if (!id && request.method === "GET") return data({ tokens: await listApiTokens(db, access.user.sub) });
        if (!id && request.method === "POST") {
          // A leaked token must not be able to outlive its own revocation.
          if (access.apiToken) return fail("Create API tokens in the browser, under Account settings", 403);
          const value = await body(request);
          if (!record(value)) return fail("Expected a token name");
          let created;
          try { created = await createApiToken(db, access.user, value); } catch (err) {
            if (err instanceof Error && err.constructor === Error) return fail(err.message);
            throw err;
          }
          return data({ token: created.token, apiToken: created.view }, 201);
        }
        if (id && request.method === "DELETE") {
          return await revokeApiToken(db, access.user.sub, id) ? data({ revoked: id }) : notFound();
        }
        return fail("Method not allowed", 405);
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
          (provider === "github" ? "https://github.com" : auth?.giteaUrl ?? ""));
        if (!host) return fail("Enter a Gitea server URL or configure GITEA_URL");
        const username = url.searchParams.get("owner")?.trim() || linked?.username || access.user?.username;
        const headerToken = request.headers.get("X-Git-Token")?.trim() || undefined;
        let token = headerToken;
        let tokenSource: "header" | "vault" | "public" = headerToken ? "header" : "public";
        if (!token && access.session && linked?.target) {
          const vaultToken = await getFederatedAccessToken(auth, access.session, linked.target, db);
          if (vaultToken) {
            token = vaultToken;
            tokenSource = "vault";
          }
        }
        try {
          const repos = await listRepositories({ provider, host, username, token });
          return data({ provider, host, username: username ?? null, tokenSource, repos });
        } catch (err) {
          return data({ error: err instanceof Error ? err.message : "Could not load repositories", problem: problemOf(err) }, 502);
        }
      }

      if (path === "/api/workspace" || path === "/api/workspace/set-aside" || path === "/api/texts/search") {
        if (request.method !== (path.endsWith("set-aside") ? "PUT" : "GET")) return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const subject = access.user?.sub ?? "";
        if (path === "/api/workspace") return data(await readWorkspace(db, subject));
        if (path === "/api/texts/search") return data({ texts: await searchTexts(db, (new URL(request.url).searchParams.get("query") ?? "").slice(0, 400)) });
        const value = await body(request);
        if (!record(value) || typeof value.item !== "string" || !value.item || value.item.length > 300) return fail("Expected an item of the report");
        const amount = value.amount === undefined || value.amount === null ? null : Number(value.amount);
        if (amount !== null && !Number.isInteger(amount)) return fail("Expected a whole number");
        await putAside(db, subject, value.item, amount);
        return data({ item: value.item, amount });
      }

      const presetMatch = /^\/api\/presets(?:\/([^/]+))?$/.exec(path);
      if (presetMatch) {
        const id = presetMatch[1], trying = id === "try";
        if (!(id ? trying ? ["POST"] : ["PUT", "DELETE"] : ["GET", "POST"]).includes(request.method)) return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        if (request.method === "GET") return data({ presets: await listPresets(db, new URL(request.url).searchParams.get("in")?.startsWith("de") ? "de" : "en") });
        if (request.method === "DELETE") return await removePreset(db, id!) ? data({ deleted: id }) : notFound();

        const value = await body(request);
        if (!record(value)) return fail("Expected a preset");
        const given: PresetInput = {};
        if (typeof value.name === "string") given.name = value.name.trim().slice(0, 120);
        if (value.locale !== undefined && !(given.locale = tag(value.locale))) return fail("Use a valid BCP-47 locale tag (e.g. de-AT or de-AT-x-oma)");
        if (typeof value.instructions === "string") given.instructions = value.instructions.trim().slice(0, 4000);
        if (value.glossary !== undefined && !record(value.glossary)) return fail("Glossary must map source terms to target terms");
        if (record(value.glossary)) given.glossary = readGlossary(value.glossary);
        if (value.samples !== undefined && !(given.samples = readSamples(value.samples))) return fail("Send every example, in the order `presets try` returns them");
        const { name, locale } = given;
        if (name === "" || (request.method === "POST" && (!name || !locale))) return fail("A preset needs a name and a locale tag");
        if (request.method === "PUT") {
          if (value.ifRevision !== undefined && typeof value.ifRevision !== "string") return fail("Expected a preset revision");
          const saved = await updatePreset(db, id!, given, value.ifRevision);
          if (saved === "changed") return fail("The preset has changed. Load it again.", 409);
          return saved ? data({ preset: saved }) : notFound();
        }
        if (!trying) return data({ preset: await createPreset(db, { ...given, name: name!, locale: locale! }, writerOf(access).author) }, 201);
        const translate = await translatorFor(access.user?.sub);
        if (!translate) return data({ error: NO_AI, problem: "ai_missing" }, 409);
        try {
          const samples = await writeSamples(translate, { name: name!, locale: locale!, parentLocale: "", instructions: given.instructions ?? "", glossary: given.glossary ?? {} });
          return samples ? data({ samples }) : data({ error: "AI could not write the examples", problem: "ai_failed" }, 502);
        } catch (err) {
          return data({ error: "AI could not write the examples", problem: aiProblem(err) }, 502);
        }
      }

      const textsMatch = /^\/api\/projects\/([^/]+)\/texts\/([^/]+)(?:\/(check|undo|suggest|history|push))?$/.exec(path);
      if (textsMatch) {
        const project = decodeURIComponent(textsMatch[1]!);
        const locale = tag(decodeURIComponent(textsMatch[2]!));
        const action = textsMatch[3];
        if (!slug.test(project)) return notFound();
        if (request.method !== (!action || action === "history" ? "GET" : action === "check" ? "PUT" : "POST")) return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        if (!locale) return fail("Use a valid BCP-47 locale tag");
        if (!action) {
          const list = await listTexts(db, project, locale);
          return list ? data(list) : fail("No catalog synced yet", 409);
        }
        if (action === "history") return data({ changes: await textHistory(db, project, locale, new URL(request.url).searchParams.get("key") ?? "") });
        const value = await body(request);
        if (!record(value)) return fail("Expected a text");
        if (action === "check") {
          const keys = Array.isArray(value.keys) ? value.keys.filter((key): key is string => typeof key === "string") : [];
          if (!keys.length || keys.length > 500) return fail("Provide 1 to 500 keys");
          const changed = await checkTexts(db, project, locale, keys, value.checked !== false, writerOf(access).author);
          emitProjectEvent(project, { type: "drafts", locale });
          return data({ changed });
        }
        if (action === "push") {
          const { gitCommit, messages = {}, replace = [] } = value, catalog = readCatalog(value.catalog);
          if (!catalog) return fail("Invalid v1 catalog");
          if (locale === catalog.sourceLocale) return fail("Use a target language");
          if (gitCommit === undefined ? value.dryRun !== true : !isCommit(gitCommit)) return fail("Invalid Git commit");
          if (!record(messages)) return fail("Expected messages");
          if (!Array.isArray(replace) || replace.some(key => typeof key !== "string")) return fail("Expected the keys to replace");
          const flags = { main: value.main === true, dryRun: value.dryRun === true, allowMissing: value.allowMissing === true };
          const report = await push(db, { project, locale, catalog, messages, replace, commit: (gitCommit as string) ?? "0".repeat(40), ...flags });
          if (!report) return fail(`The project ${project} has no language ${locale}. \`schmaeh languages set\` adds it`, 404);
          return report.published || flags.dryRun ? data(report) : data({ ...report, error: reasonFor(report) }, 409);
        }
        const key = value.key;
        if (typeof key !== "string") return fail("Expected a key");
        if (action === "undo") {
          const done = await undo(db, project, { locale, key });
          if (!done?.keys.length) return fail("There is nothing to take back for this text", 409);
          emitProjectEvent(project, { type: "drafts", locale });
          return data({ undone: key });
        }
        const catalogId = await latestCatalogId(db, project);
        const catalog = catalogId && await loadCatalog(db, project, catalogId);
        if (!catalog || !Object.hasOwn(catalog.entries, key) || catalog.entries[key]!.kind === "local") return notFound();
        const translate = await translatorFor(access.user?.sub);
        if (!translate) return data({ error: NO_AI, problem: "ai_missing" }, 409);
        const nearby = Object.keys(catalog.entries).filter(other => other !== key && catalog.entries[other]!.kind !== "local" && placeOf(other) === placeOf(key)).slice(0, 12);
        const rows = nearby.length ? await db`SELECT key, value FROM drafts WHERE project = ${project} AND catalog = ${catalogId}
          AND locale = ${locale} AND key IN ${db(nearby)}` as { key: string; value: string }[] : [];
        try {
          const wish = typeof value.wish === "string" ? value.wish.slice(0, 300) : undefined;
          const neighbours = Object.fromEntries(nearby.map(other => {
            const entry = catalog.entries[other]!;
            return [other, { source: entry.kind === "local" ? "" : entry.source, translation: rows.find(row => row.key === other)?.value }];
          }));
          return data({ suggestions: await suggest(translate, catalog, key, await loadVoice(db, project, locale), wish, neighbours) });
        } catch (err) {
          return data({ error: "AI could not suggest anything", problem: aiProblem(err) }, 502);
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
        if (!token && access.session && linked?.target) {
          token = await getFederatedAccessToken(auth, access.session, linked.target, db);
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
          const id = await importCatalog(db, project, valid, commit);
          await db`UPDATE project_connections SET synced_at = now(), problem = NULL WHERE project = ${project}`;
          const carried = await carryOverAll(db, project, valid, id);
          emitProjectEvent(project, { type: "overview" });
          void icons?.refresh(project, access.session).catch(cause => icons.failed(project, cause));
          return data({ catalog: id, entries: Object.keys(valid.entries).length, carried, commit, path: foundPath });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Could not sync catalog from repository";
          await db`UPDATE project_connections SET problem = ${problemOf(err)}, last_maintenance_at = now(), last_maintenance_status = 'error',
            last_maintenance_summary = ${message.slice(0, 500)} WHERE project = ${project}`;
          emitProjectEvent(project, { type: "overview" });
          return data({ error: message, problem: problemOf(err) }, 502);
        }
      }

      const iconsMatch = /^\/api\/projects\/([^/]+)\/icons(?:\/([^/]+))?$/.exec(path);
      if (iconsMatch) {
        const project = decodeURIComponent(iconsMatch[1]!), blob = iconsMatch[2];
        if (!slug.test(project)) return notFound();
        if (request.method !== "GET" && (blob || request.method !== "PUT")) return fail("Method not allowed", 405);
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!icons) return fail("PostgreSQL unavailable", 503);
        if (blob && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(blob)) return notFound();
        try {
          if (blob) {
            const picture = await icons.picture(project, blob, new URL(request.url).searchParams.get("path") ?? "", access.session);
            // The address has the hash of the picture in it, so what is behind it never changes.
            return picture ? new Response(picture as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } }) : notFound();
          }
          if (request.method === "PUT") {
            const value = await body(request);
            if (!record(value) || typeof value.path !== "string" || value.path.length > 1000) return fail("Expected the path of an image");
            if (!icons.on) return fail("This server has no S3 bucket to keep icons in", 409);
            if (!await icons.choose(project, value.path.trim().replace(/^\/+/, ""), access.session)) return fail("There is no such image in the repository", 404);
          }
          const list = await icons.list(project, access.session);
          return list ? data(list) : notFound();
        } catch (err) {
          return data({ error: err instanceof Error ? err.message : "Could not read the repository", problem: problemOf(err) }, problemOf(err) === "icon_unreadable" ? 422 : 502);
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
        const catalog = await latestCatalogId(db, project);
        return catalog ? data({ catalog }) : notFound();
      }

      const eventsMatch = /^\/api\/projects\/([^/]+)\/events$/.exec(path);
      if (eventsMatch || path === "/api/workspace/events") {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const project = eventsMatch ? decodeURIComponent(eventsMatch[1]!) : EVERY_PROJECT;
        if (eventsMatch && !slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        const encoder = new TextEncoder();
        let cleanup: (() => void) | undefined;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (chunk: string) => {
              try { controller.enqueue(encoder.encode(chunk)); } catch {}
            };
            send(`event: ready\ndata: ${JSON.stringify({ project, ts: Date.now() })}\n\n`);
            const unsub = subscribeProjectEvents(project, evt => {
              send(`event: update\ndata: ${JSON.stringify(evt)}\n\n`);
            });
            // An expired or revoked login must not keep listening.
            const heartbeat = setInterval(() => void authorize(request).then(
              still => { if (still.ok) send(": ping\n\n"); else cleanup?.(); },
              () => send(": ping\n\n"),
            ), 25_000);
            cleanup = () => {
              clearInterval(heartbeat);
              unsub();
              try { controller.close(); } catch {}
            };
            request.signal.addEventListener("abort", () => cleanup?.(), { once: true });
          },
          cancel() {
            cleanup?.();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          },
        });
      }

      const jobMatch = /^\/api\/projects\/([^/]+)\/jobs(?:\/([^/]+)(?:\/(cancel|undo))?)?$/.exec(path);
      if (jobMatch) {
        const project = decodeURIComponent(jobMatch[1]!);
        const jobId = jobMatch[2] ? decodeURIComponent(jobMatch[2]) : undefined;
        const action = jobMatch[3];
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);

        if (!jobId && request.method === "GET") {
          const jobs = await db`SELECT id, project, locale, locale_name, status, total_keys, completed_keys, failed_keys,
            current_chunk, total_chunks, message, problem, reused_keys, rewrites, started_at, updated_at, finished_at
            FROM translation_jobs WHERE project = ${project}
            ORDER BY started_at DESC LIMIT 100`;
          return data({ jobs });
        }
        if (jobId && action === "cancel" && request.method === "POST") {
          const ok = await cancelTranslationJob(db, project, jobId);
          return ok ? data({ cancelled: true, id: jobId }) : fail("Agent is not running", 409);
        }
        if (jobId && action === "undo" && request.method === "POST") {
          const done = await undo(db, project, { jobId });
          if (!done?.keys.length) return fail("This agent changed nothing that can be taken back", 409);
          emitProjectEvent(project, { type: "drafts", locale: done.locale });
          return data({ undone: done.keys.length, locale: done.locale });
        }
        if (jobId && !action && request.method === "GET") {
          const [job] = await db`SELECT id, project, locale, locale_name, status, total_keys, completed_keys, failed_keys,
            current_chunk, total_chunks, message, problem, logs, started_at, updated_at, finished_at
            FROM translation_jobs WHERE project = ${project} AND id = ${jobId}`;
          return job ? data({ job }) : notFound();
        }
        return fail("Method not allowed", 405);
      }

      const overviewMatch = /^\/api\/projects\/([^/]+)\/overview$/.exec(path);
      if (overviewMatch) {
        if (request.method !== "GET") return fail("Method not allowed", 405);
        const project = decodeURIComponent(overviewMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const [conn] = await db`SELECT project, provider, host, owner, repo, branch, catalog_path,
          default_channel, default_locale, linked_user_id, linked_username, updated_at,
          auto_sync_enabled, auto_sync_interval_minutes, auto_translate_enabled,
          last_maintenance_at, last_maintenance_status, last_maintenance_summary, synced_at, icon_path
          FROM project_connections WHERE project = ${project}`;
        if (!conn) return notFound();

        let latestCatalog: string | null = null;
        let latestCommit: string | null = null;
        let importedAt: string | null = null;
        const [commitRow] = await db`SELECT catalog, git_commit, imported_at
          FROM catalog_commits WHERE project = ${project} AND NOT branch ORDER BY imported_at DESC LIMIT 1`;
        if (commitRow?.catalog) {
          latestCatalog = commitRow.catalog;
          latestCommit = commitRow.git_commit;
          importedAt = commitRow.imported_at;
        } else {
          const [fallback] = await db`SELECT digest AS catalog FROM catalogs WHERE project = ${project} LIMIT 1`;
          if (fallback?.catalog) latestCatalog = fallback.catalog;
        }

        let latest: {
          catalog: string;
          commit: string | null;
          importedAt: string | null;
          sourceLocale: string;
          totalEntries: number;
          translatableEntries: number;
        } | null = null;

        if (latestCatalog) {
          const [meta] = await db`SELECT
            data->>'sourceLocale' AS source_locale,
            (SELECT count(*)::int FROM jsonb_object_keys(data->'entries')) AS total_entries,
            (SELECT count(*)::int FROM jsonb_each(data->'entries') WHERE value->>'kind' <> 'local') AS translatable_entries
            FROM catalogs WHERE project = ${project} AND digest = ${latestCatalog}`;
          if (meta) {
            latest = {
              catalog: latestCatalog,
              commit: latestCommit,
              importedAt,
              sourceLocale: meta.source_locale,
              totalEntries: Number(meta.total_entries ?? 0),
              translatableEntries: Number(meta.translatable_entries ?? 0),
            };
          }
        }

        const configured = await db`SELECT locale, name, parent_locale, instructions, glossary, updated_at
          FROM project_locales WHERE project = ${project} AND removed_at IS NULL ORDER BY name ASC, locale ASC`;
        const removed = await db`SELECT locale FROM project_locales WHERE project = ${project} AND removed_at IS NOT NULL` as { locale: string }[];
        const draftStats = latestCatalog
          ? await db`SELECT locale,
              count(*) FILTER (WHERE reviewed)::int AS approved,
              count(*) FILTER (WHERE NOT reviewed)::int AS draft
              FROM drafts WHERE project = ${project} AND catalog = ${latestCatalog}
              GROUP BY locale`
          : [];
        const releaseRows = latestCatalog
          ? await db`SELECT locale, digest FROM releases
              WHERE project = ${project} AND channel = ${conn.default_channel} AND catalog = ${latestCatalog}`
          : [];

        const statsByLocale = new Map<string, { approved: number; draft: number }>(
          (draftStats as { locale: string; approved: number; draft: number }[]).map(row => [
            row.locale,
            { approved: Number(row.approved ?? 0), draft: Number(row.draft ?? 0) },
          ]),
        );
        const releaseByLocale = new Map<string, string>(
          (releaseRows as { locale: string; digest: string }[]).map(row => [row.locale, row.digest]),
        );

        const translatable = latest?.translatableEntries ?? 0;
        const seen = new Set<string>(removed.map(row => row.locale));
        const locales = (configured as {
          locale: string;
          name: string;
          parent_locale: string;
          instructions: string;
          glossary: Record<string, string>;
        }[]).map(row => {
          seen.add(row.locale);
          const stat = statsByLocale.get(row.locale) ?? { approved: 0, draft: 0 };
          return {
            locale: row.locale,
            name: row.name,
            parentLocale: row.parent_locale || "",
            instructions: row.instructions || "",
            glossary: row.glossary ?? {},
            approved: stat.approved,
            draft: stat.draft,
            missing: Math.max(0, translatable - stat.approved - stat.draft),
            publishedDigest: releaseByLocale.get(row.locale) ?? null,
          };
        });

        for (const [loc, stat] of statsByLocale.entries()) {
          if (seen.has(loc)) continue;
          seen.add(loc);
          locales.push({
            locale: loc,
            name: loc,
            parentLocale: "",
            instructions: "",
            glossary: {},
            approved: stat.approved,
            draft: stat.draft,
            missing: Math.max(0, translatable - stat.approved - stat.draft),
            publishedDigest: releaseByLocale.get(loc) ?? null,
          });
        }

        const jobs = await db`SELECT id, locale, locale_name, status, total_keys, completed_keys, failed_keys,
          current_chunk, total_chunks, message, started_at, updated_at, finished_at
          FROM translation_jobs WHERE project = ${project}
          ORDER BY started_at DESC LIMIT 8`;

        let unusedKeys: string[] = [];
        if (latestCatalog) {
          // Read the catalog's keys once. Testing `data->'entries' ? key` per draft unpacks the whole
          // catalog for every row, and PostgreSQL keeps each copy until the query ends (gigabytes).
          const unusedRows = await db`SELECT key FROM (
              SELECT key FROM drafts WHERE project = ${project}
              EXCEPT
              SELECT jsonb_object_keys(data->'entries') FROM catalogs WHERE ${inUse(db, project, latestCatalog)}
            ) unused
            ORDER BY key ASC
            LIMIT 500` as { key: string }[];
          unusedKeys = unusedRows.map(r => r.key);
        }

        const [used] = await db`SELECT path FROM project_icons WHERE project = ${project}`;
        const icon = { on: Boolean(icons?.on), chosen: conn.icon_path || null, used: used?.path ?? null };
        return data({ connection: conn, latest, locales, jobs, unusedKeys, icon });
      }

      const localeMatch = /^\/api\/projects\/([^/]+)\/locales(?:\/([^/]+?)(\/describe)?)?$/.exec(path);
      if (localeMatch) {
        const project = decodeURIComponent(localeMatch[1]!);
        const rawLocale = localeMatch[2] ? decodeURIComponent(localeMatch[2]) : undefined;
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);

        if (!rawLocale && request.method === "GET") {
          const rows = await db`SELECT locale, name, parent_locale, instructions, glossary, updated_at
            FROM project_locales WHERE project = ${project} AND removed_at IS NULL ORDER BY name ASC, locale ASC`;
          return data({ locales: rows });
        }

        if (!rawLocale) return fail("Method not allowed", 405);
        const canonicalLocale = tag(rawLocale);
        if (!canonicalLocale) return fail("Use a valid BCP-47 locale tag (e.g. de-AT or de-AT-x-wien)");

        const describeOnly = Boolean(localeMatch[3]);
        if (request.method === "DELETE" && !describeOnly) {
          // Its name, instructions and glossary stay, so `languages.set` brings it back as it was.
          const removed = await db`UPDATE project_locales SET removed_at = now() WHERE project = ${project} AND locale = ${canonicalLocale} AND removed_at IS NULL RETURNING locale`;
          if (removed.length) await noteLanguage(db, project, canonicalLocale, "removed", writerOf(access).author);
          emitProjectEvent(project, { type: "overview", locale: canonicalLocale });
          return data({ deleted: canonicalLocale });
        }

        if (request.method === "PUT") {
          const value = await body(request);
          if (!record(value)) return fail("Expected language configuration");
          const [current] = await db`SELECT name, parent_locale, instructions, glossary, removed_at FROM project_locales
            WHERE project = ${project} AND locale = ${canonicalLocale}`;
          const name = typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 120) : current?.name ?? canonicalLocale;
          const parentRaw = typeof value.parentLocale === "string" ? value.parentLocale.trim() : current?.parent_locale ?? "";
          const parentLocale = parentRaw ? (tag(parentRaw) ?? "") : "";
          if (parentRaw && !parentLocale) return fail("Parent locale must be a valid BCP-47 tag");
          const instructions = typeof value.instructions === "string" ? value.instructions.trim().slice(0, 4000) : current?.instructions ?? "";
          if (value.glossary !== undefined && !record(value.glossary)) return fail("Glossary must map source terms to target terms");
          const glossary: Record<string, string> = record(value.glossary) ? readGlossary(value.glossary) : current?.glossary ?? {};
          const glossaryJson = JSON.stringify(glossary);
          if (current && (instructions !== current.instructions || !Bun.deepEquals(glossary, current.glossary ?? {}))) await stampVoice(db, project, canonicalLocale);
          const [saved] = await db`INSERT INTO project_locales (
              project, locale, name, parent_locale, instructions, glossary, updated_at
            ) VALUES (
              ${project}, ${canonicalLocale}, ${name}, ${parentLocale}, ${instructions}, ${glossaryJson}::text::jsonb, now()
            )
            ON CONFLICT (project, locale) DO UPDATE SET
              name = excluded.name,
              parent_locale = excluded.parent_locale,
              instructions = excluded.instructions,
              glossary = excluded.glossary,
              removed_at = NULL,
              voice_changed_at = CASE WHEN (project_locales.instructions, project_locales.glossary)
                IS DISTINCT FROM (excluded.instructions, excluded.glossary) THEN now() ELSE project_locales.voice_changed_at END,
              updated_at = now()
            RETURNING locale, name, parent_locale, instructions, glossary, updated_at`;
          const before = current && { name: current.name, parentLocale: current.parent_locale ?? "", instructions: current.instructions ?? "", glossary: current.glossary ?? {} };
          const what = !current ? "added" : current.removed_at ? "back" : Bun.deepEquals(before, { name, parentLocale, instructions, glossary }) ? "" : Bun.deepEquals({ ...before, name }, { name, parentLocale, instructions, glossary }) ? "name" : "voice";
          if (what) await noteLanguage(db, project, canonicalLocale, what, writerOf(access).author, what === "voice" || what === "name" ? before : undefined);
          if (what === "voice" || what === "back") {
            await recheckTexts(db, project, canonicalLocale, before);
            emitProjectEvent(project, { type: "drafts", locale: canonicalLocale });
          }
          emitProjectEvent(project, { type: "overview", locale: canonicalLocale });
          // Automatically kick off on-the-fly translation for newly added languages when AI is configured.
          const translate = describeOnly ? undefined : await translatorFor(access.user?.sub);
          if (translate) {
            void translateLocaleRemaining(db, project, canonicalLocale, { translate, startedBy: access.user?.sub }).catch(err =>
              console.error("Background locale translation failed:", err instanceof Error ? err.message : err),
            );
          }
          return data({ locale: saved });
        }

        return fail("Method not allowed", 405);
      }

      const localeTranslateMatch = /^\/api\/projects\/([^/]+)\/locales\/([^/]+)\/(translate|rewrite|preview)$/.exec(path);
      if (localeTranslateMatch) {
        if (request.method !== "POST") return fail("Method not allowed", 405);
        const project = decodeURIComponent(localeTranslateMatch[1]!);
        const rawLocale = decodeURIComponent(localeTranslateMatch[2]!);
        if (!slug.test(project)) return notFound();
        const canonicalLocale = tag(rawLocale);
        if (!canonicalLocale) return fail("Use a valid BCP-47 locale tag");
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const translate = await translatorFor(access.user?.sub);
        const task = localeTranslateMatch[3];
        if (task === "preview") {
          const value = await body(request);
          if (!record(value)) return fail("Expected a voice");
          if (!translate) return data({ error: NO_AI, problem: "ai_missing" }, 409);
          const saved = await loadVoice(db, project, canonicalLocale);
          const parent = typeof value.parentLocale === "string" ? value.parentLocale.trim() : saved.parentLocale;
          const voice: Voice = {
            locale: canonicalLocale,
            name: typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 120) : saved.name,
            parentLocale: parent ? tag(parent) ?? "" : "",
            instructions: typeof value.instructions === "string" ? value.instructions.trim().slice(0, 4000) : saved.instructions,
            glossary: record(value.glossary) ? readGlossary(value.glossary) : saved.glossary,
          };
          if (value.focus !== undefined && (typeof value.focus !== "string" || !value.focus)) return fail("Expected a text key");
          try {
            const preview = await previewVoice(db, translate, project, voice, Math.max(0, Math.floor(Number(value.skip) || 0)), value.focus);
            return preview ? data(preview) : fail("No catalog synced yet", 409);
          } catch (err) {
            if (err instanceof RangeError && err.message === "Unknown preview text") return notFound();
            return data({ error: "AI could not write a preview", problem: aiProblem(err) }, 502);
          }
        }
        void translateLocaleRemaining(db, project, canonicalLocale, { translate, startedBy: access.user?.sub, rewrite: task === "rewrite" }).catch(err =>
          console.error("Background locale translation failed:", err instanceof Error ? err.message : err),
        );
        return data({ started: true, locale: canonicalLocale }, 202);
      }

      const cleanupMatch = /^\/api\/projects\/([^/]+)\/cleanup$/.exec(path);
      if (cleanupMatch) {
        if (request.method !== "POST") return fail("Method not allowed", 405);
        const project = decodeURIComponent(cleanupMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const latestCatalog = await latestCatalogId(db, project);
        if (!latestCatalog) return fail("No catalog synced yet", 400);
        // Read the catalog's keys once; see the overview's unused keys.
        const deleted = await db`WITH used AS MATERIALIZED (
            SELECT jsonb_object_keys(data->'entries') AS key FROM catalogs WHERE ${inUse(db, project, latestCatalog)}
          )
          DELETE FROM drafts d
          WHERE d.project = ${project}
            AND NOT EXISTS (SELECT 1 FROM used WHERE used.key = d.key)
          RETURNING d.key` as { key: string }[];
        const uniqueKeys = new Set(deleted.map(r => r.key)).size;
        return data({ removedRows: deleted.length, removedKeys: uniqueKeys });
      }

      const maintMatch = /^\/api\/projects\/([^/]+)\/maintenance(?:\/(run|fetch))?$/.exec(path);
      if (maintMatch) {
        const project = decodeURIComponent(maintMatch[1]!);
        const sub = maintMatch[2];
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);

        if (sub && request.method === "POST") {
          void runProjectMaintenance(db, project, { auth, icons, translatorFor, session: access.session, forceTranslate: sub === "run" }).catch(err =>
            console.error("Background project maintenance failed:", err instanceof Error ? err.message : err),
          );
          return data({ started: true }, 202);
        }

        if (!sub && request.method === "PUT") {
          const value = await body(request);
          if (!record(value)) return fail("Expected maintenance schedule");
          const { autoSyncEnabled = null, autoTranslateEnabled = null } = value;
          if ([autoSyncEnabled, autoTranslateEnabled].some(flag => flag !== null && typeof flag !== "boolean")) return fail("Expected true or false");
          const rawInterval = value.autoSyncIntervalMinutes === undefined ? null : Number(value.autoSyncIntervalMinutes);
          if (rawInterval !== null && !Number.isFinite(rawInterval)) return fail("The interval must be a number of minutes");
          const autoSyncIntervalMinutes = rawInterval === null ? null : Math.min(43_200, Math.max(15, Math.round(rawInterval)));
          const [saved] = await db`UPDATE project_connections
            SET auto_sync_enabled = COALESCE(${autoSyncEnabled}::boolean, auto_sync_enabled),
                auto_sync_interval_minutes = COALESCE(${autoSyncIntervalMinutes}::integer, auto_sync_interval_minutes),
                auto_translate_enabled = COALESCE(${autoTranslateEnabled}::boolean, auto_translate_enabled),
                updated_at = now()
            WHERE project = ${project}
            RETURNING auto_sync_enabled, auto_sync_interval_minutes, auto_translate_enabled,
              last_maintenance_at, last_maintenance_status, last_maintenance_summary`;
          if (!saved) return notFound();
          return data({ maintenance: saved });
        }

        return fail("Method not allowed", 405);
      }

      const reconnectMatch = /^\/api\/connections\/([^/]+)\/reconnect$/.exec(path);
      if (reconnectMatch) {
        if (request.method !== "POST") return fail("Method not allowed", 405);
        const project = decodeURIComponent(reconnectMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);
        const columns = db`project, provider, host, owner, repo, branch, catalog_path, default_channel, default_locale, linked_user_id, linked_username, created_by, created_at,
          auto_sync_enabled, auto_sync_interval_minutes, auto_translate_enabled, synced_at`;
        const back = await db`WITH was AS (DELETE FROM disconnected_projects WHERE project = ${project} RETURNING connection)
          INSERT INTO project_connections (${columns}, icon_path) SELECT ${columns}, COALESCE(icon_path, '') FROM was, jsonb_populate_record(NULL::project_connections, was.connection)
          ON CONFLICT (project) DO NOTHING RETURNING project`;
        if (!back.length) return notFound();
        emitProjectEvent(project, { type: "overview" });
        return data({ connected: project });
      }

      const connectionMatch = /^\/api\/connections\/([^/]+)$/.exec(path);
      if (connectionMatch) {
        const project = decodeURIComponent(connectionMatch[1]!);
        if (!slug.test(project)) return notFound();
        const access = await authorize(request);
        if (!access.ok) return access.response;
        if (!db) return fail("PostgreSQL unavailable", 503);

        if (request.method === "DELETE") {
          await db`WITH gone AS (DELETE FROM project_connections c WHERE project = ${project} RETURNING to_jsonb(c) AS connection)
            INSERT INTO disconnected_projects (project, connection, author) SELECT ${project}, connection, ${writerOf(access).author} FROM gone
            ON CONFLICT (project) DO UPDATE SET connection = excluded.connection, author = excluded.author, disconnected_at = now()`;
          emitProjectEvent(project, { type: "overview" });
          return data({ deleted: project });
        }
        if (request.method === "PUT") {
          const value = await body(request);
          if (!record(value)) return fail("Expected connection details");
          const [current] = await db`SELECT provider, host, owner, repo, branch, catalog_path, default_channel,
            default_locale, linked_user_id, linked_username, created_by FROM project_connections WHERE project = ${project}`;
          const given = (input: unknown, fallback: string) => (typeof input === "string" ? input.trim() : fallback);
          const provider: unknown = value.provider ?? current?.provider;
          if (provider !== "gitea" && provider !== "github") return fail("Provider must be gitea or github");
          const host = given(value.host, current?.host ?? "").replace(/\/+$/, "");
          const owner = given(value.owner, current?.owner ?? "");
          const repo = given(value.repo, current?.repo ?? "");
          const branch = given(value.branch, current?.branch ?? "") || "main";
          const catalogPath = given(value.catalogPath, current?.catalog_path ?? "");
          const defaultChannel = given(value.defaultChannel, current?.default_channel ?? "") || "stable";
          if (!slug.test(defaultChannel)) return fail("Channel must be lowercase letters, digits or hyphens");
          const defaultLocale = tag(given(value.defaultLocale, current?.default_locale ?? "") || "de-AT");
          if (!defaultLocale) return fail("Default language must be a valid BCP-47 tag");
          if (!host || !owner || !repo) return fail("Host, owner, and repository are required");
          const linked = access.user?.linkedAccounts?.[provider];
          // Scheduled syncs use the owner's Git login, so whoever picks another repository becomes the owner.
          const sameRepo = current?.provider === provider && current.host === host && current.owner === owner && current.repo === repo;
          const kept = sameRepo ? current : undefined;
          const linkedUserId = kept ? kept.linked_user_id : linked?.userId ?? null;
          const linkedUsername = given(value.linkedUsername, "") || (kept ? kept.linked_username : linked?.username ?? null);
          const createdBy = kept ? kept.created_by : access.user?.sub ?? null;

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
              created_by = excluded.created_by,
              -- Another repository has other pictures.
              icon_path = CASE WHEN ${Boolean(sameRepo)} THEN project_connections.icon_path ELSE '' END,
              icon_checked_at = CASE WHEN ${Boolean(sameRepo)} THEN project_connections.icon_checked_at END,
              updated_at = now()
            RETURNING project, provider, host, owner, repo, branch, catalog_path,
              default_channel, default_locale, linked_user_id, linked_username, updated_at`;
          await db`DELETE FROM disconnected_projects WHERE project = ${project}`;
          return data({ connection: saved });
        }
        return fail("Method not allowed", 405);
      }

      const publicLocales = /^\/v1\/projects\/([^/]+)\/locales$/.exec(path);
      if (publicLocales) {
        const project = decodeURIComponent(publicLocales[1]!);
        if (!slug.test(project)) return notFound();
        if (request.method !== "GET" && request.method !== "HEAD") return fail("Method not allowed", 405);
        if (!db) return fail("PostgreSQL unavailable", 503);
        const rows = await db`SELECT locale, name FROM project_locales WHERE project = ${project} AND removed_at IS NULL ORDER BY name ASC, locale ASC`;
        return publicJson(request, canonical({ locales: rows }), "public, max-age=30, must-revalidate");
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
          // Apps offer the languages listed here, so a removed one must not be among them.
          const rows = await db`SELECT locale, digest FROM releases r
            WHERE project = ${project} AND channel = ${channel} AND catalog = ${catalog}
              AND NOT EXISTS (SELECT FROM project_locales l WHERE l.project = r.project AND l.locale = r.locale AND l.removed_at IS NOT NULL)`;
          if (!rows.length) return notFound();
          const release: Release = { v: 1, catalog, bundles: Object.fromEntries(rows.map((row: { locale: string; digest: string }) => [row.locale, row.digest])) };
          return publicJson(request, canonical(release), "public, max-age=60, must-revalidate");
        }
        if (!locale || tag(locale) !== locale || !revision || !digest.test(revision)) return notFound();
        const [row] = await db`SELECT body FROM bundles WHERE project = ${project} AND channel = ${channel}
          AND catalog = ${catalog} AND locale = ${locale} AND digest = ${revision}`;
        return row ? publicJson(request, row.body, "public, max-age=31536000, immutable") : notFound();
      }

      const snapshot = /^\/v1\/projects\/([^/]+)\/channels\/([^/]+)\/snapshot$/.exec(path);
      if (snapshot) {
        const [, project, channel] = snapshot as unknown as [string, string, string];
        if (!slug.test(project) || !slug.test(channel)) return notFound();
        if (request.method !== "POST") return fail("Method not allowed", 405);
        if (!db) return fail("PostgreSQL unavailable", 503);
        if (!await latestCatalogId(db, project)) return fail(`Schmäh has no texts of a project called ${project}`, 404);
        const value = await body(request);
        const catalog = record(value) ? readCatalog(value.catalog) : undefined;
        if (!catalog) return fail("Expected a v1 catalog");
        return data({ v: 1, catalog: sha(canonical(catalog)), bundles: await snapshotBundles(db, project, channel, catalog) } satisfies Snapshot);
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
        if (!isCommit(gitCommit)) return fail("Invalid Git commit");
        const catalog = readCatalog(value.catalog);
        if (!catalog) return fail("Invalid v1 catalog");
        if (value.branch !== undefined && typeof value.branch !== "boolean") return fail("branch is true or false");
        const id = await importCatalog(db, project, catalog, gitCommit, value.branch);
        const carried = await carryOverAll(db, project, catalog, id);
        emitProjectEvent(project, { type: "overview" });
        return data({ catalog: id, entries: Object.keys(catalog.entries).length, carried }, 201);
      }

      if (!revision) return fail("Method not allowed", 405);
      const catalog = await loadCatalog(db, project, revision);
      if (!catalog) return notFound();
      if (!action && request.method === "GET") {
        return Response.json(catalog, {
          status: 200,
          headers: { "Cache-Control": "private, max-age=31536000, immutable" },
        });
      }
      if (!locale || tag(locale) !== locale || locale === catalog.sourceLocale) return fail("Use a canonical target locale");

      if (action === "drafts" && request.method === "GET") {
        const rows = await db`SELECT key, value, reviewed FROM drafts
          WHERE project = ${project} AND catalog = ${revision} AND locale = ${locale} ORDER BY key`;
        return data({ drafts: rows });
      }

      if (action === "drafts" && request.method === "PUT") {
        const value = await body(request);
        if (!record(value) || !record(value.messages)) {
          return fail("Expected messages");
        }
        const reviewed = typeof value.reviewed === "boolean" ? value.reviewed : true;
        const entries = Object.entries(value.messages);
        if (!entries.length || entries.length > 2000) return fail("Provide 1 to 2000 messages");
        const texts: Record<string, { value: string; reviewed: boolean }> = Object.create(null);
        for (const [key, message] of entries) {
          const source = Object.hasOwn(catalog.entries, key) ? catalog.entries[key] : undefined;
          if (!source || !text(message) || !compatible(source, message)) return fail(`Invalid translation for ${key}`);
          texts[key] = { value: message, reviewed };
        }
        const channel = await channelOf(db, project);
        await together(db, async tx => {
          await lockLanguage(tx, project, locale);
          // The first texts of a version must not be all it has.
          const [live] = await tx`SELECT 1 FROM releases WHERE project = ${project} AND channel = ${channel} AND catalog = ${revision} AND locale = ${locale}`;
          if (!live) await carryOver(tx, project, channel, catalog, revision, locale);
          await writeTexts(tx, { project, catalogId: revision, catalog, locale }, texts, writerOf(access));
          await publishLocaleBundle(tx, project, channel, revision, locale);
        });
        emitProjectEvent(project, { type: "drafts", locale });
        return data({ saved: entries.length });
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
        const inputs = novel.map(key => translationInput(key, catalog.entries[key]!));
        if (inputs.reduce((total, entry) => total + entry.key.length + entry.source.length, 0) > 20_000) {
          return fail("Batch is too large; choose fewer keys");
        }
        const candidates: Record<string, unknown> = { ...reused };
        const voice = await loadVoice(db, project, locale);
        let inferenceError: string | undefined;
        const translate = inputs.length ? await translatorFor(access.user?.sub) : undefined;
        if (inputs.length) {
          if (!translate) inferenceError = "Configure an AI proxy and model in your account settings (or CLIPROXY_* on the server) to generate new translations";
          else {
            try {
              Object.assign(candidates, Object.fromEntries(Object.entries(await translate(catalog.sourceLocale, locale, inputs, contextOf(voice)))
                .filter(([key]) => novel.includes(key))));
            } catch { inferenceError = "CLIProxyAPI could not generate this batch"; }
          }
        }
        const { good } = sortAnswers(catalog, pending, candidates, voice);
        const rows = Object.entries(good).map(([key, { value, concern }]) => ({
          project, catalog: revision, locale, key, source_signature: entrySignature(catalog, key), value, reviewed: false,
          origin: "ai", updated_at: new Date().toISOString(), concern: concern?.code ?? null, concern_detail: concern?.detail ?? null,
        }));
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
        const previous = inheritFrom ? await loadCatalog(db, project, inheritFrom) : undefined;
        if (inheritFrom && !previous) return fail("Previous catalog not found", 404);
        return await db.begin(async tx => {
          await lockLanguage(tx, project, locale);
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
            for (const [key, translated] of Object.entries(unchangedMessages(previous, catalog, prior))) {
              messages[key] = translated;
              carried.add(key);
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
          const bundleId = await release(tx, project, channel, { v: 1, catalog: revision, locale, messages });
          // What is live on the app's own channel is stored, so that people see it and the next version has it.
          if (carried.size && channel === await channelOf(tx, project)) for (const keys of inParts([...carried])) {
            const earlier = new Map((await tx`SELECT * FROM drafts WHERE project = ${project} AND catalog = ${inheritFrom} AND locale = ${locale} AND key IN ${tx(keys)}` as Record<string, any>[]).map(row => [row.key, row]));
            await tx`INSERT INTO drafts ${tx(keys.map(key => ({
              origin: null, author: null, updated_at: null, concern: null, concern_detail: null, checked_at: null, checked_by: null, voice: null,
              ...(earlier.get(key)?.value === messages[key] ? earlier.get(key) : {}),
              project, catalog: revision, locale, key, source_signature: entrySignature(catalog, key), value: messages[key], reviewed: true,
            })))} ON CONFLICT DO NOTHING`;
          }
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
