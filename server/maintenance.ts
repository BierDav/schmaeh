import type { SQL } from "bun";
import type { LocaleContext, makeTranslator, TranslationInput } from "./ai";
import { getFederatedAccessToken, type GitProvider, type OAuthProviderConfig, type SessionRecord, type SessionUser } from "./auth";
import { fetchRepoCatalog } from "./git";
import { emitProjectEvent } from "./events";
import { canonical, compatible, placeholders, wellFormed, type Bundle, type Catalog, type Messages } from "../packages/client/src/protocol";
import { createCatalog, channel as selfChannel, project as selfProject } from "../src/i18n/catalog";
import selfEnglish from "../src/i18n/en.json";

const sha = (input: string) => new Bun.CryptoHasher("sha256").update(input).digest("hex");
const activeJobControllers = new Map<string, AbortController>();

export async function cancelTranslationJob(db: SQL, project: string, jobId: string): Promise<boolean> {
  const controller = activeJobControllers.get(jobId);
  if (controller) {
    controller.abort();
    activeJobControllers.delete(jobId);
  }
  const [updated] = await db`UPDATE translation_jobs
    SET status = 'cancelled',
        message = 'Cancelled by user',
        updated_at = now(),
        finished_at = now()
    WHERE id = ${jobId} AND project = ${project} AND status = 'running'
    RETURNING id, locale`;
  if (!updated) return false;
  await appendJobLog(db, project, jobId, { level: "warn", msg: "Cancelled by user." });
  await db`UPDATE project_connections
    SET last_maintenance_status = 'ok', last_maintenance_summary = 'Cancelled by user'
    WHERE project = ${project} AND last_maintenance_status = 'running'`;
  emitProjectEvent(project, { type: "overview", locale: updated.locale as string, jobId });
  return true;
}

async function appendJobLog(
  db: SQL,
  project: string,
  jobId: string,
  entry: { level: "info" | "warn" | "error"; msg: string },
) {
  try {
    const item = JSON.stringify([{ ts: new Date().toISOString(), ...entry }]);
    await db`UPDATE translation_jobs
      SET logs = (COALESCE(logs, '[]'::jsonb) || ${item}::text::jsonb), updated_at = now()
      WHERE id = ${jobId}`;
    emitProjectEvent(project, { type: "job", jobId });
  } catch (err) {
    console.error("Failed to append job log:", err instanceof Error ? err.message : err);
  }
}

function entrySignature(catalog: Catalog, key: string) {
  return sha(canonical({ key, sourceLocale: catalog.sourceLocale, entry: catalog.entries[key] }));
}

function isValidText(input: unknown): input is string {
  return typeof input === "string" && input.length <= 16_384 && !input.includes("\0") && wellFormed(input);
}

/** Group keys by top-level namespace into chunks of up to 50 keys and 18k chars. */
function chunkByNamespace(catalog: Catalog, keys: string[]): string[][] {
  const byNs = new Map<string, string[]>();
  for (const key of keys) {
    const ns = key.includes(".") ? key.slice(0, key.indexOf(".")) : "_root";
    const list = byNs.get(ns);
    if (list) list.push(key);
    else byNs.set(ns, [key]);
  }
  const chunks: string[][] = [];
  for (const group of byNs.values()) {
    let current: string[] = [];
    let chars = 0;
    for (const key of group) {
      const entry = catalog.entries[key];
      if (!entry || entry.kind === "local") continue;
      const size = key.length + entry.source.length;
      if (current.length >= 50 || (current.length > 0 && chars + size > 18_000)) {
        chunks.push(current);
        current = [];
        chars = 0;
      }
      current.push(key);
      chars += size;
    }
    if (current.length) chunks.push(current);
  }
  return chunks;
}

/** Publish all saved translations for a locale directly to the project's delivery channel. */
export async function publishLocaleBundle(
  db: SQL,
  project: string,
  channel: string,
  catalogId: string,
  locale: string,
): Promise<number> {
  const rows = await db`SELECT key, value FROM drafts
    WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}` as { key: string; value: string }[];
  if (!rows.length) return 0;
  const messages: Messages = Object.create(null);
  for (const { key, value } of rows) messages[key] = value;
  const bundle: Bundle = { v: 1, catalog: catalogId, locale, messages };
  const serialized = canonical(bundle);
  const bundleId = sha(serialized);
  await db.begin(async tx => {
    await tx`INSERT INTO bundles (project, channel, catalog, locale, digest, body)
      VALUES (${project}, ${channel}, ${catalogId}, ${locale}, ${bundleId}, ${serialized}) ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO releases (project, channel, catalog, locale, digest)
      VALUES (${project}, ${channel}, ${catalogId}, ${locale}, ${bundleId})
      ON CONFLICT (project, channel, catalog, locale) DO UPDATE SET digest = excluded.digest`;
  });
  return rows.length;
}

async function translateSingleLocale(
  db: SQL,
  project: string,
  channel: string,
  catalog: Catalog,
  catalogId: string,
  loc: { locale: string; name: string; parent_locale: string; instructions: string; glossary: Record<string, string> },
  translate: ReturnType<typeof makeTranslator> | undefined,
  onProgress?: (summary: string) => Promise<void>,
): Promise<{ drafted: number; reused: number }> {
  if (loc.locale === catalog.sourceLocale) return { drafted: 0, reused: 0 };

  const translatableKeys = Object.entries(catalog.entries)
    .filter(([, entry]) => entry.kind !== "local")
    .map(([key]) => key);

  const existingRows = await db`SELECT key FROM drafts
    WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${loc.locale}` as { key: string }[];
  const existing = new Set(existingRows.map(r => r.key));
  const missing = translatableKeys.filter(k => !existing.has(k));
  if (!missing.length) return { drafted: 0, reused: 0 };

  const jobId = crypto.randomUUID();
  const controller = new AbortController();
  activeJobControllers.set(jobId, controller);
  await db`INSERT INTO translation_jobs (id, project, locale, locale_name, status, total_keys, completed_keys, failed_keys, current_chunk, total_chunks, message, logs)
    VALUES (${jobId}, ${project}, ${loc.locale}, ${loc.name}, 'running', ${missing.length}, 0, 0, 0, 0, ${`Preparing ${missing.length.toLocaleString()} keys…`}, '[]'::jsonb)`;
  await appendJobLog(db, project, jobId, { level: "info", msg: `Started agent for ${loc.name} (${loc.locale}) — ${missing.length.toLocaleString()} missing keys.` });
  emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });

  let reused = 0;
  let drafted = 0;
  let failed = 0;

  try {
    // 1. Reuse translation memory first
    const signatures = missing.map(k => entrySignature(catalog, k));
    const memory = await db`SELECT DISTINCT ON (key) key, value FROM drafts
      WHERE project = ${project} AND locale = ${loc.locale} AND source_signature = ANY(${signatures}::text[])
      ORDER BY key, catalog` as { key: string; value: string }[];
    const reusedMap: Messages = Object.fromEntries(memory.map(r => [r.key, r.value]));
    const reusedRows = Object.entries(reusedMap)
      .filter(([k, v]) => isValidText(v) && compatible(catalog.entries[k]!, v))
      .map(([k, v]) => ({
        project,
        catalog: catalogId,
        locale: loc.locale,
        key: k,
        source_signature: entrySignature(catalog, k),
        value: v,
        reviewed: true,
      }));
    if (reusedRows.length) {
      await db`INSERT INTO drafts ${db(reusedRows)} ON CONFLICT DO NOTHING`;
      reused = reusedRows.length;
    }

    // 2. Chunked AI translation for novel missing keys
    const novel = missing.filter(k => !Object.hasOwn(reusedMap, k));
    const chunks = novel.length && translate ? chunkByNamespace(catalog, novel) : [];
    await db`UPDATE translation_jobs
      SET completed_keys = ${reused}, total_chunks = ${chunks.length},
          message = ${chunks.length ? `Running ${chunks.length} chunks…` : "Reused from translation memory"},
          updated_at = now()
      WHERE id = ${jobId}`;

    if (novel.length && translate) {
      const localeContext: LocaleContext = {
        name: loc.name,
        parentLocale: loc.parent_locale || undefined,
        instructions: loc.instructions || undefined,
        glossary: loc.glossary && Object.keys(loc.glossary).length ? loc.glossary : undefined,
      };
      for (let i = 0; i < chunks.length; i++) {
        if (controller.signal.aborted) break;
        const chunkKeys = chunks[i]!;
        const ns = chunkKeys[0]?.includes(".") ? chunkKeys[0].slice(0, chunkKeys[0].indexOf(".")) : "general";
        const msg = `Chunk ${i + 1}/${chunks.length} (${ns}) · ${(reused + drafted).toLocaleString()}/${missing.length.toLocaleString()} keys`;
        await db`UPDATE translation_jobs
          SET current_chunk = ${i + 1}, message = ${msg}, updated_at = now()
          WHERE id = ${jobId} AND status = 'running'`;
        if (onProgress) await onProgress(`${loc.name} (${loc.locale}): ${msg}`);

        const inputs: TranslationInput[] = chunkKeys.map(key => {
          const entry = catalog.entries[key]!;
          if (entry.kind === "local") throw new Error("Unexpected local entry");
          return entry.kind === "icu"
            ? { key, source: entry.source, format: "icu" as const, args: entry.args }
            : { key, source: entry.source, format: entry.kind, placeholders: placeholders(entry.source) };
        });
        try {
          const output = await translate(catalog.sourceLocale, loc.locale, inputs, localeContext);
          if (controller.signal.aborted) break;
          const rows = chunkKeys.flatMap(key => {
            const candidate = output[key];
            return isValidText(candidate) && compatible(catalog.entries[key]!, candidate)
              ? [{ project, catalog: catalogId, locale: loc.locale, key, source_signature: entrySignature(catalog, key), value: candidate, reviewed: true }]
              : [];
          });
          if (rows.length) {
            await db`INSERT INTO drafts ${db(rows)} ON CONFLICT DO NOTHING`;
            drafted += rows.length;
          }
          const chunkFailed = chunkKeys.length - rows.length;
          failed += chunkFailed;
          await appendJobLog(db, project, jobId, {
            level: chunkFailed ? "warn" : "info",
            msg: `Chunk ${i + 1}/${chunks.length} (${ns}): saved ${rows.length}/${chunkKeys.length}${chunkFailed ? `, ${chunkFailed} rejected` : ""}.`,
          });
        } catch (chunkErr) {
          if (controller.signal.aborted) break;
          failed += chunkKeys.length;
          await appendJobLog(db, project, jobId, {
            level: "error",
            msg: `Chunk ${i + 1}/${chunks.length} (${ns}) failed: ${chunkErr instanceof Error ? chunkErr.message : "error"}`,
          });
        }
        await db`UPDATE translation_jobs
          SET completed_keys = ${reused + drafted}, failed_keys = ${failed}, updated_at = now()
          WHERE id = ${jobId} AND status = 'running'`;
        emitProjectEvent(project, { type: "drafts", locale: loc.locale, jobId });
      }
    }

    if (drafted > 0 || reused > 0) {
      await publishLocaleBundle(db, project, channel, catalogId, loc.locale);
      await appendJobLog(db, project, jobId, { level: "info", msg: `Published bundle to channel '${channel}'.` });
    }
    if (controller.signal.aborted) {
      return { drafted, reused };
    }
    const doneMsg = `Completed: ${drafted.toLocaleString()} AI + ${reused.toLocaleString()} reused${failed ? ` (${failed} failed)` : ""}`;
    await db`UPDATE translation_jobs
      SET status = 'completed', completed_keys = ${reused + drafted}, failed_keys = ${failed},
          message = ${doneMsg}, updated_at = now(), finished_at = now()
      WHERE id = ${jobId} AND status = 'running'`;
    await appendJobLog(db, project, jobId, { level: "info", msg: doneMsg });
    emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });
    return { drafted, reused };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Translation failed";
    await db`UPDATE translation_jobs
      SET status = 'error', message = ${errMsg.slice(0, 400)}, updated_at = now(), finished_at = now()
      WHERE id = ${jobId} AND status = 'running'`;
    await appendJobLog(db, project, jobId, { level: "error", msg: errMsg });
    emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });
    throw err;
  } finally {
    activeJobControllers.delete(jobId);
  }
}

async function resolveSessionForUser(db: SQL, subject: string | null): Promise<SessionRecord | undefined> {
  if (!subject) return undefined;
  const [row] = await db`SELECT id, profile FROM sessions
    WHERE subject = ${subject} AND expires_at > now()
    ORDER BY created_at DESC LIMIT 1`;
  if (!row) return undefined;
  const profile = (typeof row.profile === "string" ? JSON.parse(row.profile) : row.profile) as SessionUser & {
    _accessToken?: string;
    _refreshToken?: string;
    _accessTokenExpiresAt?: number;
  };
  const { _accessToken, _refreshToken, _accessTokenExpiresAt, ...user } = profile;
  return {
    id: row.id as string,
    user,
    accessToken: typeof _accessToken === "string" ? _accessToken : undefined,
    refreshToken: typeof _refreshToken === "string" ? _refreshToken : undefined,
    accessTokenExpiresAt: typeof _accessTokenExpiresAt === "number" ? _accessTokenExpiresAt : undefined,
  };
}

/** Translate all remaining missing keys for a single locale in the background. */
export async function translateLocaleRemaining(
  db: SQL,
  project: string,
  targetLocale: string,
  options: { translate?: ReturnType<typeof makeTranslator> },
): Promise<{ ok: boolean; summary: string }> {
  const [conn] = await db`SELECT project, default_channel FROM project_connections WHERE project = ${project}`;
  if (!conn) return { ok: false, summary: "Project not found" };

  const [commitRow] = await db`SELECT catalog FROM catalog_commits WHERE project = ${project} ORDER BY imported_at DESC LIMIT 1`;
  const [fallback] = commitRow ? [commitRow] : await db`SELECT digest AS catalog FROM catalogs WHERE project = ${project} LIMIT 1`;
  const catalogId = fallback?.catalog as string | undefined;
  if (!catalogId) return { ok: false, summary: "No catalog synced yet" };

  const [catRow] = await db`SELECT data FROM catalogs WHERE project = ${project} AND digest = ${catalogId}`;
  if (!catRow?.data) return { ok: false, summary: "Catalog not found" };
  const catalog = catRow.data as Catalog;

  const [locRow] = await db`SELECT locale, name, parent_locale, instructions, glossary
    FROM project_locales WHERE project = ${project} AND locale = ${targetLocale}`;
  const loc = locRow
    ? {
        locale: locRow.locale as string,
        name: locRow.name as string,
        parent_locale: (locRow.parent_locale as string) || "",
        instructions: (locRow.instructions as string) || "",
        glossary: (locRow.glossary as Record<string, string>) || {},
      }
    : { locale: targetLocale, name: targetLocale, parent_locale: "", instructions: "", glossary: {} };

  if (!options.translate) {
    const msg = "Configure an AI proxy and model in your account settings (or CLIPROXY_* on the server) to run AI translation";
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'error', last_maintenance_summary = ${msg}
      WHERE project = ${project}`;
    return { ok: false, summary: msg };
  }

  await db`UPDATE project_connections
    SET last_maintenance_status = 'running', last_maintenance_summary = ${`Starting translation for ${loc.name} (${loc.locale})…`}
    WHERE project = ${project}`;

  try {
    const { drafted, reused } = await translateSingleLocale(
      db,
      project,
      conn.default_channel as string,
      catalog,
      catalogId,
      loc,
      options.translate,
      async summary => {
        await db`UPDATE project_connections SET last_maintenance_summary = ${summary} WHERE project = ${project}`;
      },
    );
    const summary = `Translated ${loc.name} (${loc.locale}): ${drafted.toLocaleString()} AI + ${reused.toLocaleString()} reused`;
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'ok', last_maintenance_summary = ${summary}
      WHERE project = ${project}`;
    return { ok: true, summary };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Translation failed";
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'error', last_maintenance_summary = ${message.slice(0, 500)}
      WHERE project = ${project}`;
    return { ok: false, summary: message };
  }
}

export async function runProjectMaintenance(
  db: SQL,
  project: string,
  options: {
    auth?: OAuthProviderConfig;
    /** The translator for a user: the one who started the run, else the user who connected the project. */
    translatorFor?: (subject: string | undefined) => Promise<ReturnType<typeof makeTranslator> | undefined>;
    session?: SessionRecord;
    forceTranslate?: boolean;
  },
): Promise<{ ok: boolean; summary: string }> {
  const [conn] = await db`SELECT project, provider, host, owner, repo, branch, catalog_path,
    default_channel, auto_translate_enabled, created_by
    FROM project_connections WHERE project = ${project}`;
  if (!conn) return { ok: false, summary: "Project connection not found" };

  await db`UPDATE project_connections
    SET last_maintenance_status = 'running', last_maintenance_summary = 'Syncing repository…'
    WHERE project = ${project}`;

  try {
    const provider = conn.provider as GitProvider;
    const session = options.session ?? await resolveSessionForUser(db, conn.created_by as string | null);
    const linked = session?.user.linkedAccounts?.[provider];
    let token: string | undefined;
    if (session && linked?.target) {
      token = await getFederatedAccessToken(options.auth, session, linked.target, db);
    }

    const { catalog: fetched, commit, path: foundPath } = await fetchRepoCatalog({
      provider,
      host: conn.host as string,
      owner: conn.owner as string,
      repo: conn.repo as string,
      branch: conn.branch as string,
      catalogPath: (conn.catalog_path as string) || undefined,
      token,
    });

    const catalog = fetched as Catalog;
    const serialized = canonical(catalog);
    const catalogId = sha(serialized);
    const entryCount = Object.keys(catalog.entries).length;

    await db.begin(async tx => {
      await tx`INSERT INTO catalogs (project, digest, data) VALUES (${project}, ${catalogId}, ${serialized}::text::jsonb)
        ON CONFLICT DO NOTHING`;
      await tx`INSERT INTO catalog_commits (project, catalog, git_commit) VALUES (${project}, ${catalogId}, ${commit})
        ON CONFLICT DO NOTHING`;
    });

    const shouldTranslate = Boolean(options.forceTranslate || conn.auto_translate_enabled);
    let totalDrafted = 0;
    let totalReused = 0;
    let localesProcessed = 0;

    if (shouldTranslate) {
      const translate = await options.translatorFor?.(options.session?.user.sub ?? (conn.created_by as string | null) ?? undefined);
      const locales = await db`SELECT locale, name, parent_locale, instructions, glossary
        FROM project_locales WHERE project = ${project} ORDER BY locale ASC` as {
          locale: string;
          name: string;
          parent_locale: string;
          instructions: string;
          glossary: Record<string, string>;
        }[];

      for (const loc of locales) {
        if (loc.locale === catalog.sourceLocale) continue;
        localesProcessed++;
        const { drafted, reused } = await translateSingleLocale(
          db,
          project,
          conn.default_channel as string,
          catalog,
          catalogId,
          loc,
          translate,
          async summary => {
            await db`UPDATE project_connections SET last_maintenance_summary = ${summary} WHERE project = ${project}`;
          },
        );
        totalDrafted += drafted;
        totalReused += reused;
      }
    }

    const parts = [`Synced ${entryCount.toLocaleString()} entries (${foundPath})`];
    if (shouldTranslate && localesProcessed > 0) {
      parts.push(`translated ${totalDrafted.toLocaleString()} AI + ${totalReused.toLocaleString()} reused across ${localesProcessed} language(s)`);
    }
    const summary = parts.join(" · ");
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'ok', last_maintenance_summary = ${summary}
      WHERE project = ${project}`;
    return { ok: true, summary };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Maintenance failed";
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'error', last_maintenance_summary = ${message.slice(0, 500)}
      WHERE project = ${project}`;
    return { ok: false, summary: message };
  }
}

export function startMaintenanceScheduler(
  db: SQL | undefined,
  options: {
    auth?: OAuthProviderConfig;
    translatorFor?: (subject: string | undefined) => Promise<ReturnType<typeof makeTranslator> | undefined>;
  },
) {
  if (!db) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const due = await db`SELECT project FROM project_connections
        WHERE auto_sync_enabled = true
          AND COALESCE(last_maintenance_status, '') <> 'running'
          AND (last_maintenance_at IS NULL OR last_maintenance_at + make_interval(mins => GREATEST(auto_sync_interval_minutes, 15)) <= now())
        ORDER BY last_maintenance_at ASC NULLS FIRST
        LIMIT 5` as { project: string }[];
      for (const row of due) {
        await runProjectMaintenance(db, row.project, options);
      }
    } catch {
      // Ignore transient DB errors on background tick.
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, 60_000);
  timer.unref();
}

/**
 * Ensures Schmäh's own built-in catalog is registered in Postgres on startup,
 * carries over existing translations from earlier catalogs, publishes them for
 * the current build digest, and translates any newly added keys on the fly.
 */
export async function syncSelfCatalog(
  db: SQL | undefined,
  translate?: ReturnType<typeof makeTranslator>,
) {
  if (!db) return;
  try {
    const catalog = createCatalog(selfEnglish);
    const serialized = canonical(catalog);
    const catalogId = sha(serialized);
    await db`INSERT INTO catalogs (project, digest, data) VALUES (${selfProject}, ${catalogId}, ${serialized}::text::jsonb)
      ON CONFLICT DO NOTHING`;

    const locales = await db`SELECT locale, name, parent_locale, instructions, glossary
      FROM project_locales WHERE project = ${selfProject} ORDER BY locale ASC` as {
        locale: string;
        name: string;
        parent_locale: string;
        instructions: string;
        glossary: Record<string, string>;
      }[];

    const draftLocales = await db`SELECT DISTINCT locale FROM drafts WHERE project = ${selfProject}` as { locale: string }[];
    const allLocales = new Map(locales.map(l => [l.locale, l]));
    for (const row of draftLocales) {
      if (!allLocales.has(row.locale)) {
        allLocales.set(row.locale, { locale: row.locale, name: row.locale, parent_locale: "", instructions: "", glossary: {} });
      }
    }

    for (const loc of allLocales.values()) {
      if (loc.locale === catalog.sourceLocale) continue;
      // Carry over all compatible translations from previous catalogs immediately
      await translateSingleLocale(db, selfProject, selfChannel, catalog, catalogId, loc, translate);
    }
  } catch (err) {
    console.error("Self catalog sync failed:", err instanceof Error ? err.message : err);
  }
}
