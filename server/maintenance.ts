import type { SQL } from "bun";
import type { makeTranslator } from "./ai";
import { getFederatedAccessToken, latestSession, maintainLogins, type GitProvider, type OAuthProviderConfig, type SessionRecord } from "./auth";
import { fetchRepoCatalog } from "./git";
import { emitProjectEvent } from "./events";
import type { Icons } from "./icons";
import { aiProblem, NO_AI, problemOf, type Problem } from "./problems";
import { channelOf, contextOf, currentVoice, entrySignature, importCatalog, inOldVoice, inParts, isValidText, latestCatalogId, loadCatalog, lockLanguage, markReplaced, publishLocaleBundle, sha, sortAnswers, together, translationInput, writeTexts, type Voice } from "./texts";
import { canonical, compatible, type Catalog } from "../packages/client/src/protocol";
import type { Concern } from "../shared/texts";
import { createCatalog, channel as selfChannel, project as selfProject } from "../src/i18n/catalog";
import selfEnglish from "../src/i18n/en.json";
import selfGerman from "../scripts/schmaeh-de-AT.json";

const activeJobControllers = new Map<string, AbortController>();
/** `project locale` pairs an agent of this server is working on; a second one would do the same work twice. */
const busyLanguages = new Set<string>();
/** Languages a run through a whole project has not come to yet, as "project locale". */
const queuedLanguages = new Set<string>();
export const isQueued = (project: string, locale: string) => queuedLanguages.has(`${project} ${locale}`);

/** This server is about to stop. It starts no more work; what there is waits for the next server. */
let leaving = false;
/** Work through several languages. It has to come to its end before this server stops, or the later ones would be forgotten. */
const rounds = new Set<Promise<unknown>>();
function round<T>(task: Promise<T>): Promise<T> {
  rounds.add(task);
  const done = () => { rounds.delete(task); };
  task.then(done, done);
  return task;
}

/** Apps whose repository is being read. */
const fetching = new Set<string>();

/** Longer than any AI request takes. An agent that has not moved for this long died with its server. */
export const STALE_MINUTES = 5;

export async function cancelTranslationJob(db: SQL, project: string, jobId: string): Promise<boolean> {
  const controller = activeJobControllers.get(jobId);
  if (controller) {
    controller.abort();
    activeJobControllers.delete(jobId);
  }
  const [updated] = await db`UPDATE translation_jobs
    SET status = 'cancelled',
        message = 'Stopped by a person',
        updated_at = now(),
        finished_at = now()
    WHERE id = ${jobId} AND project = ${project} AND status = 'running'
    RETURNING id, locale`;
  if (!updated) return false;
  await appendJobLog(db, project, jobId, { level: "warn", msg: "Stopped by a person." });
  await db`UPDATE project_connections
    SET last_maintenance_status = 'ok', last_maintenance_summary = 'Stopped by a person'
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

type LocaleRow = { locale: string; name: string; parent_locale: string; instructions: string; glossary: Record<string, string> };

async function translateSingleLocale(
  db: SQL,
  project: string,
  channel: string,
  catalog: Catalog,
  catalogId: string,
  loc: LocaleRow,
  translate: ReturnType<typeof makeTranslator> | undefined,
  onProgress?: (summary: string) => Promise<void>,
  /** Write AI's own texts again instead of the missing ones, after the voice changed. */
  rewrite = false,
  /** Only take over what is known from before, and leave the rest missing. */
  carryOnly = false,
  /** Whose AI [translate] is, for a server that has to go on with it. */
  startedBy?: string,
): Promise<{ drafted: number; reused: number; problem?: Problem }> {
  if (loc.locale === catalog.sourceLocale) return { drafted: 0, reused: 0 };
  const busyKey = `${project} ${loc.locale}`;
  if (busyLanguages.has(busyKey)) return { drafted: 0, reused: 0 };
  busyLanguages.add(busyKey);
  try {
    return await (carryOnly ? carryOver(db, project, channel, catalog, catalogId, loc.locale) : translateLocale(db, project, channel, catalog, catalogId, loc, translate, onProgress, rewrite, startedBy));
  } finally {
    busyLanguages.delete(busyKey);
  }
}

/**
 * Takes over what a text said before, for texts that did not change, with everything known about it. Does not publish.
 * What a branch of the app says only counts where the app itself never had the text. A draft that was neither approved nor live is not taken.
 * Texts from before edits had a time, and copies of the same edit, are as old as each other; the version of the app that came last has the right one.
 */
async function takeOver(db: SQL, project: string, catalog: Catalog, catalogId: string, locale: string, missing: string[]): Promise<string[]> {
  const memory = await db`WITH versions AS MATERIALIZED (
      SELECT catalog, bool_and(branch) AS branch, max(imported_at) AS imported_at FROM catalog_commits WHERE project = ${project} GROUP BY catalog
    ), live AS MATERIALIZED (
      SELECT r.catalog, m.key, m.value FROM releases r JOIN bundles b USING (project, channel, catalog, locale, digest), jsonb_each_text(b.body::jsonb->'messages') m
      WHERE r.project = ${project} AND r.locale = ${locale}
        AND r.catalog IN (SELECT catalog FROM drafts WHERE project = ${project} AND locale = ${locale} AND NOT reviewed)
    )
    SELECT DISTINCT ON (key) key, value, origin, author, updated_at, concern, concern_detail, checked_at, checked_by, voice FROM drafts d LEFT JOIN versions v USING (catalog)
    WHERE project = ${project} AND locale = ${locale} AND source_signature = ANY(${missing.map(key => entrySignature(catalog, key))}::text[])
      AND (reviewed OR (d.catalog, key, value) IN (SELECT catalog, key, value FROM live))
    ORDER BY key, COALESCE(v.branch, false), updated_at DESC NULLS LAST, v.imported_at DESC NULLS LAST, catalog` as ({ key: string; value: string } & Record<string, unknown>)[];
  const rows = memory
    .filter(({ key, value }) => isValidText(value) && compatible(catalog.entries[key]!, value))
    .map(row => ({ ...row, project, catalog: catalogId, locale, source_signature: entrySignature(catalog, row.key), reviewed: true }));
  for (const part of inParts(rows)) await db`INSERT INTO drafts ${db(part)} ON CONFLICT DO NOTHING`;
  return rows.map(row => row.key);
}

/** Without AI, a new set of texts still starts with the translations of everything that stayed the same. */
export async function carryOver(db: SQL, project: string, channel: string, catalog: Catalog, catalogId: string, locale: string) {
  const reused = await together(db, async tx => {
    await lockLanguage(tx, project, locale);
    const stored = new Set((await tx`SELECT key FROM drafts WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}` as { key: string }[]).map(row => row.key));
    const missing = Object.keys(catalog.entries).filter(key => catalog.entries[key]!.kind !== "local" && !stored.has(key));
    const taken = missing.length ? (await takeOver(tx, project, catalog, catalogId, locale, missing)).length : 0;
    if (taken) await publishLocaleBundle(tx, project, channel, catalogId, locale);
    return taken;
  });
  if (reused) emitProjectEvent(project, { type: "drafts", locale });
  return { drafted: 0, reused };
}

/** Carries over what did not change in every language of a catalog that was just imported. Returns how many texts that were. */
export async function carryOverAll(db: SQL, project: string, catalog: Catalog, catalogId: string): Promise<number> {
  const channel = await channelOf(db, project);
  let carried = 0;
  for (const { locale } of await localesOf(db, project)) if (locale !== catalog.sourceLocale) carried += (await carryOver(db, project, channel, catalog, catalogId, locale)).reused;
  return carried;
}

async function translateLocale(
  db: SQL,
  project: string,
  channel: string,
  catalog: Catalog,
  catalogId: string,
  loc: LocaleRow,
  translate: ReturnType<typeof makeTranslator> | undefined,
  onProgress: ((summary: string) => Promise<void>) | undefined,
  rewrite: boolean,
  startedBy: string | undefined,
): Promise<{ drafted: number; reused: number; problem?: Problem }> {
  const translatableKeys = Object.entries(catalog.entries)
    .filter(([, entry]) => entry.kind !== "local")
    .map(([key]) => key);

  const existingRows = await db`SELECT d.key, d.origin, ${inOldVoice(db)} AS old FROM drafts d LEFT JOIN project_locales l ON l.project = d.project AND l.locale = d.locale
    WHERE d.project = ${project} AND d.catalog = ${catalogId} AND d.locale = ${loc.locale}` as { key: string; origin: string | null; old: boolean | null }[];
  const existing = new Map(existingRows.map(r => [r.key, r.origin]));
  // After a run that was stopped, only the texts it did not get to still have the old voice.
  const old = new Set(existingRows.filter(r => r.origin === "ai" && r.old).map(r => r.key));
  const missing = translatableKeys.filter(k => (rewrite ? (old.size ? old.has(k) : existing.get(k) === "ai") : !existing.has(k)));
  if (!missing.length) return { drafted: 0, reused: 0 };

  const jobId = crypto.randomUUID();
  const controller = new AbortController();
  activeJobControllers.set(jobId, controller);
  await db`INSERT INTO translation_jobs (id, project, locale, locale_name, status, total_keys, completed_keys, failed_keys, current_chunk, total_chunks, message, logs, rewrites, started_by)
    VALUES (${jobId}, ${project}, ${loc.locale}, ${loc.name}, 'running', ${missing.length}, 0, 0, 0, 0, ${`Preparing ${missing.length.toLocaleString()} texts…`}, '[]'::jsonb, ${rewrite}, ${startedBy ?? null})`;
  if (leaving) {
    await leaveToNext(db, [jobId]);
    activeJobControllers.delete(jobId);
    return { drafted: 0, reused: 0 };
  }
  await appendJobLog(db, project, jobId, { level: "info", msg: `Started on ${loc.name}: ${missing.length.toLocaleString()} ${rewrite ? "texts to rewrite" : "missing texts"}.` });
  emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });

  const at = { project, catalogId, catalog, locale: loc.locale };
  const inVoice = await currentVoice(db, project, loc.locale);
  const voice: Voice = { locale: loc.locale, name: loc.name, parentLocale: loc.parent_locale || "", instructions: loc.instructions || "", glossary: loc.glossary ?? {} };
  let reused = 0;
  let drafted = 0;
  let failed = 0;
  let refused = 0;
  let problem: Problem | undefined;

  try {
    // 1. Reuse translation memory first, with everything known about each text
    const known = new Set<string>();
    if (!rewrite) {
      for (const key of await takeOver(db, project, catalog, catalogId, loc.locale, missing)) known.add(key);
      reused = known.size;
    }

    // 2. Chunked AI translation for novel missing keys
    const novel = missing.filter(k => !known.has(k));
    const chunks = novel.length && translate ? chunkByNamespace(catalog, novel) : [];
    if (novel.length && !translate) {
      failed = novel.length;
      problem = "ai_missing";
      await appendJobLog(db, project, jobId, { level: "error", msg: NO_AI });
    }
    await db`UPDATE translation_jobs
      SET completed_keys = ${reused}, reused_keys = ${reused}, total_chunks = ${chunks.length},
          message = ${chunks.length ? `Writing in ${chunks.length} parts…` : "Carried over what did not change"},
          updated_at = now()
      WHERE id = ${jobId}`;

    if (reused) await appendJobLog(db, project, jobId, { level: "info", msg: `Carried over ${reused.toLocaleString()} texts that did not change.` });
    if (novel.length && translate) {
      const stopped = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true }));
      stopped.catch(() => {});
      for (let i = 0; i < chunks.length; i++) {
        if (controller.signal.aborted) break;
        const chunkKeys = chunks[i]!;
        const ns = chunkKeys[0]?.includes(".") ? chunkKeys[0].slice(0, chunkKeys[0].indexOf(".")) : "general";
        const msg = `Part ${i + 1} of ${chunks.length} (${ns}), ${(reused + drafted).toLocaleString()} of ${missing.length.toLocaleString()} texts`;
        await db`UPDATE translation_jobs
          SET current_chunk = ${i + 1}, message = ${msg}, updated_at = now()
          WHERE id = ${jobId} AND status = 'running'`;
        if (onProgress) await onProgress(`${loc.name} (${loc.locale}): ${msg}`);

        try {
          const output = await Promise.race([stopped, translate(catalog.sourceLocale, loc.locale, chunkKeys.map(key => translationInput(key, catalog.entries[key]!)), contextOf(voice))]);
          if (controller.signal.aborted) break;
          const { good, rejected } = sortAnswers(catalog, chunkKeys, output, voice);
          if (!rewrite) await markReplaced(db, project, loc.locale, good);
          // Somebody may have written one of them in the meantime. Their text stays.
          const now = await db`SELECT key, origin FROM drafts WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${loc.locale} AND key IN ${db(chunkKeys)}` as { key: string; origin: string | null }[];
          for (const { key, origin } of now) if (!rewrite || origin !== "ai") delete good[key];
          const kept = now.filter(row => !rewrite || row.origin !== "ai").length;
          await writeTexts(db, at, good, { origin: "ai", author: null, jobId, voice: inVoice });
          if (!rewrite) {
            refused += Object.keys(rejected).length;
            for (const [key, value] of Object.entries(rejected)) {
              await db`INSERT INTO rejected_texts (project, catalog, locale, key, value) VALUES (${project}, ${catalogId}, ${loc.locale}, ${key}, ${value})
                ON CONFLICT (project, catalog, locale, key) DO UPDATE SET value = excluded.value, rejected_at = now()`;
            }
          }
          const saved = Object.keys(good).length;
          drafted += saved + kept;
          const chunkFailed = chunkKeys.length - saved - kept;
          failed += chunkFailed;
          await appendJobLog(db, project, jobId, {
            level: chunkFailed ? "warn" : "info",
            msg: `Part ${i + 1} of ${chunks.length} (${ns}): wrote ${saved} of ${chunkKeys.length} texts${chunkFailed ? `; ${chunkFailed} left out a value or broke a form and were not used` : ""}.`,
          });
        } catch (chunkErr) {
          if (controller.signal.aborted) break;
          failed += chunkKeys.length;
          problem = aiProblem(chunkErr);
          await appendJobLog(db, project, jobId, {
            level: "error",
            msg: `Part ${i + 1} of ${chunks.length} (${ns}) failed: ${chunkErr instanceof Error ? chunkErr.message : "error"}`,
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
      await appendJobLog(db, project, jobId, { level: "info", msg: controller.signal.aborted ? "What was written before the stop is live." : "Everything written is live." });
    }
    if (controller.signal.aborted) {
      emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });
      return { drafted, reused };
    }
    // Answers that were no use are listed one by one; no answer at all is the fault of the service.
    if (failed > refused && !drafted) problem ??= "ai_failed";
    // An agent that translated nothing has not completed anything.
    const status = failed && problem && drafted + reused === 0 ? "error" : "completed";
    const doneMsg = status === "error"
      ? `Failed: none of ${failed.toLocaleString()} texts could be written`
      : `Finished: ${drafted.toLocaleString()} written${reused ? `, ${reused.toLocaleString()} carried over` : ""}${failed ? `, ${failed} failed` : ""}`;
    await db`UPDATE translation_jobs
      SET status = ${status}, completed_keys = ${reused + drafted}, failed_keys = ${failed}, reused_keys = ${reused}, problem = ${problem ?? null},
          message = ${doneMsg}, updated_at = now(), finished_at = now()
      WHERE id = ${jobId} AND status = 'running'`;
    await appendJobLog(db, project, jobId, { level: status === "error" ? "error" : "info", msg: doneMsg });
    emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });
    return { drafted, reused, problem };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Translation failed";
    await db`UPDATE translation_jobs
      SET status = 'error', message = ${errMsg.slice(0, 400)}, problem = 'unknown', updated_at = now(), finished_at = now()
      WHERE id = ${jobId} AND status = 'running'`;
    await appendJobLog(db, project, jobId, { level: "error", msg: errMsg });
    emitProjectEvent(project, { type: "overview", locale: loc.locale, jobId });
    throw err;
  } finally {
    activeJobControllers.delete(jobId);
  }
}

/** Translate all remaining missing keys for a single locale in the background. */
export const translateLocaleRemaining = (...args: Parameters<typeof translateRemaining>) => round(translateRemaining(...args));

async function translateRemaining(
  db: SQL,
  project: string,
  targetLocale: string,
  /** [startedBy] is the user whose AI [translate] is. */
  options: { translate?: ReturnType<typeof makeTranslator>; startedBy?: string; rewrite?: boolean },
): Promise<{ ok: boolean; summary: string }> {
  const [conn] = await db`SELECT project, default_channel FROM project_connections WHERE project = ${project}`;
  if (!conn) return { ok: false, summary: "Project not found" };

  const catalogId = await latestCatalogId(db, project);
  const catalog = catalogId && await loadCatalog(db, project, catalogId);
  if (!catalogId || !catalog) return { ok: false, summary: "No catalog synced yet" };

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

  await db`UPDATE project_connections
    SET last_maintenance_status = 'running', last_maintenance_summary = ${`Starting translation for ${loc.name} (${loc.locale})…`}
    WHERE project = ${project}`;

  try {
    const { drafted, reused, problem } = await translateSingleLocale(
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
      options.rewrite,
      false,
      options.startedBy,
    );
    const ok = !problem;
    const summary = problem === "ai_missing" && !drafted ? NO_AI : `Translated ${loc.name} (${loc.locale}): ${drafted.toLocaleString()} AI + ${reused.toLocaleString()} reused`;
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = ${ok ? "ok" : "error"}, last_maintenance_summary = ${summary}
      WHERE project = ${project}`;
    return { ok, summary };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Translation failed";
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'error', last_maintenance_summary = ${message.slice(0, 500)}
      WHERE project = ${project}`;
    return { ok: false, summary: message };
  }
}

/** The languages of an app, also those that only have texts and were never set up. */
async function localesOf(db: SQL, project: string): Promise<LocaleRow[]> {
  const known = await db`SELECT locale, name, parent_locale, instructions, glossary, removed_at FROM project_locales WHERE project = ${project} ORDER BY locale` as (LocaleRow & { removed_at: Date | null })[];
  const written = await db`SELECT DISTINCT locale FROM drafts WHERE project = ${project} ORDER BY locale` as { locale: string }[];
  return [
    ...known.filter(row => !row.removed_at),
    ...written.filter(row => !known.some(item => item.locale === row.locale)).map(({ locale }) => ({ locale, name: locale, parent_locale: "", instructions: "", glossary: {} })),
  ];
}

export const runProjectMaintenance = (...args: Parameters<typeof maintainProject>) => round(maintainProject(...args));

async function maintainProject(
  db: SQL,
  project: string,
  options: {
    auth?: OAuthProviderConfig;
    /** The translator for a user: the one who started the run, else the user who connected the project. */
    translatorFor?: (subject: string | undefined) => Promise<ReturnType<typeof makeTranslator> | undefined>;
    session?: SessionRecord;
    icons?: Icons;
    forceTranslate?: boolean;
  },
): Promise<{ ok: boolean; summary: string }> {
  const [conn] = await db`SELECT project, provider, host, owner, repo, branch, catalog_path,
    default_channel, auto_translate_enabled, created_by
    FROM project_connections WHERE project = ${project}`;
  if (!conn) return { ok: false, summary: "Project connection not found" };
  if (leaving) return { ok: false, summary: "The server is about to stop" };
  fetching.add(project);

  await db`UPDATE project_connections
    SET last_maintenance_status = 'running', last_maintenance_summary = 'Syncing repository…'
    WHERE project = ${project}`;
  emitProjectEvent(project, { type: "overview" });

  let synced = false;
  try {
    const provider = conn.provider as GitProvider;
    const session = options.session ?? await latestSession(db, conn.created_by as string | null);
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
    const catalogId = await importCatalog(db, project, catalog, commit);
    const entryCount = Object.keys(catalog.entries).length;

    await db`UPDATE project_connections SET synced_at = now(), problem = NULL WHERE project = ${project}`;
    synced = true;
    emitProjectEvent(project, { type: "overview" });
    void options.icons?.refresh(project, options.session).catch(cause => options.icons!.failed(project, cause));

    const shouldTranslate = Boolean(options.forceTranslate || conn.auto_translate_enabled);
    let totalDrafted = 0;
    let totalReused = 0;
    let localesProcessed = 0;
    let problem: Problem | undefined;

    // What did not change is carried over whoever asked for this fetch, so that a new version does not start in English.
    const startedBy = options.session?.user.sub ?? (conn.created_by as string | null) ?? undefined;
    const translate = !shouldTranslate ? undefined : await options.translatorFor?.(startedBy);
    const locales = await localesOf(db, project);

    if (shouldTranslate) for (const loc of locales) queuedLanguages.add(`${project} ${loc.locale}`);
    for (const loc of locales) {
      queuedLanguages.delete(`${project} ${loc.locale}`);
      if (loc.locale === catalog.sourceLocale) continue;
      localesProcessed++;
      const { drafted, reused, problem: failure } = await translateSingleLocale(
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
        false,
        !shouldTranslate,
        startedBy,
      );
      totalDrafted += drafted;
      totalReused += reused;
      problem ??= failure;
    }

    const parts = [`Synced ${entryCount.toLocaleString()} entries (${foundPath})`];
    if (shouldTranslate && localesProcessed > 0) {
      parts.push(`translated ${totalDrafted.toLocaleString()} AI + ${totalReused.toLocaleString()} reused across ${localesProcessed} language(s)`);
    } else if (totalReused) parts.push(`carried over ${totalReused.toLocaleString()} translations`);
    const summary = parts.join(" · ");
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = ${problem ? "error" : "ok"}, last_maintenance_summary = ${summary}
      WHERE project = ${project}`;
    emitProjectEvent(project, { type: "overview" });
    return { ok: !problem, summary };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Maintenance failed";
    await db`UPDATE project_connections
      SET last_maintenance_at = now(), last_maintenance_status = 'error', last_maintenance_summary = ${message.slice(0, 500)},
          problem = ${synced ? null : problemOf(err)}
      WHERE project = ${project}`;
    emitProjectEvent(project, { type: "overview" });
    return { ok: false, summary: message };
  } finally {
    fetching.delete(project);
    for (const item of [...queuedLanguages]) if (item.startsWith(`${project} `)) queuedLanguages.delete(item);
  }
}

const leaveToNext = (db: SQL, jobs: string[]) =>
  db`UPDATE translation_jobs SET handed_over = true, updated_at = now() WHERE id IN ${db(jobs)} AND status = 'running'`;

/**
 * Before this server stops, for a new version say: ends its agents and leaves their work to the next server, see [resumeRuns].
 * Takes [patience] milliseconds at most. May be called again for what came in meanwhile.
 */
export async function handOver(db: SQL, patience: number) {
  leaving = true;
  const jobs = [...activeJobControllers.keys()];
  for (const controller of activeJobControllers.values()) controller.abort();
  if (jobs.length) await leaveToNext(db, jobs);
  for (const end = Date.now() + patience; rounds.size && Date.now() < end;) await Promise.race([Promise.allSettled([...rounds]), Bun.sleep(end - Date.now())]);
  // Still waiting for a Git host. An app that looked busy would never be fetched again; like this it is the next one.
  if (fetching.size) await db`UPDATE project_connections SET last_maintenance_status = NULL, last_maintenance_at = NULL WHERE project IN ${db([...fetching])} AND last_maintenance_status = 'running'`;
}

/** Goes on with what the server before this one left. An agent only writes what is still missing or still has the old voice. */
export const resumeRuns = (...args: Parameters<typeof resumeAll>) => round(resumeAll(...args));

async function resumeAll(db: SQL, translatorFor?: (subject: string | undefined) => Promise<ReturnType<typeof makeTranslator> | undefined>) {
  if (leaving) return;
  const left = await db`UPDATE translation_jobs SET status = 'completed', handed_over = false, message = 'Continued after a restart of the server', finished_at = now()
    WHERE handed_over AND status = 'running'
    RETURNING id, project, locale, rewrites, started_by` as { id: string; project: string; locale: string; rewrites: boolean; started_by: string | null }[];
  if (!left.length) return;
  // An agent that had not written anything yet is no news.
  await db`DELETE FROM translation_jobs WHERE id IN ${db(left.map(run => run.id))} AND completed_keys = 0`;
  for (const { project, locale } of left) queuedLanguages.add(`${project} ${locale}`);
  await Promise.all([...Map.groupBy(left, run => run.project)].map(async ([project, runs]) => {
    for (const { locale, rewrites, started_by } of runs) {
      const startedBy = started_by ?? undefined;
      queuedLanguages.delete(`${project} ${locale}`);
      await publishLatest(db, project, locale);
      await translateLocaleRemaining(db, project, locale, { translate: await translatorFor?.(startedBy), startedBy, rewrite: rewrites });
    }
  }));
}

/** Puts live what an agent had written before its server stopped. */
async function publishLatest(db: SQL, project: string, locale: string) {
  const catalogId = await latestCatalogId(db, project);
  if (catalogId) await publishLocaleBundle(db, project, await channelOf(db, project), catalogId, locale);
}

/** Agents die with a server that crashes. Without this they would look busy forever and block the schedule. */
export async function endStaleRuns(db: SQL) {
  const ended = await db`UPDATE translation_jobs SET status = 'error', problem = 'interrupted', message = 'Interrupted by a server restart', finished_at = updated_at
    WHERE status = 'running' AND updated_at < now() - make_interval(mins => ${STALE_MINUTES}) RETURNING project, locale` as { project: string; locale: string }[];
  for (const { project, locale } of ended) await publishLatest(db, project, locale);
  await db`UPDATE project_connections p SET last_maintenance_status = 'error', last_maintenance_summary = 'Interrupted by a server restart'
    WHERE last_maintenance_status = 'running' AND NOT EXISTS (SELECT 1 FROM translation_jobs j WHERE j.project = p.project AND j.status = 'running')
      AND EXISTS (SELECT 1 FROM translation_jobs j WHERE j.project = p.project AND j.problem = 'interrupted')`;
  for (const { project } of ended) emitProjectEvent(project, { type: "overview" });
}

export function startMaintenanceScheduler(
  db: SQL | undefined,
  options: {
    auth?: OAuthProviderConfig;
    translatorFor?: (subject: string | undefined) => Promise<ReturnType<typeof makeTranslator> | undefined>;
    icons?: Icons;
  },
) {
  if (!db) return;
  let busy = false;
  const resume = () => void resumeRuns(db, options.translatorFor).catch(err =>
    console.error("Could not go on with agents of the server before:", err instanceof Error ? err.message : err));
  const tick = async () => {
    if (leaving) return;
    resume();
    if (busy) return;
    busy = true;
    try {
      if (options.auth) {
        await maintainLogins(db, options.auth).catch(err =>
          console.error("Could not maintain logins:", err instanceof Error ? err.message : err));
      }
      await endStaleRuns(db);
      await options.icons?.catchUp();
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
  resume();
}

/** Schmäh's own texts in languages its authors write themselves. They fill what is missing before AI does; what people changed in Schmäh stays. */
const selfWritten: Record<string, Record<string, string>> = { "de-AT": selfGerman }, selfAuthor = "Schmäh";

async function fillSelfWritten(db: SQL, catalog: Catalog, catalogId: string, locale: string) {
  const written = selfWritten[locale];
  if (!written) return;
  await carryOver(db, selfProject, selfChannel, catalog, catalogId, locale);
  const stored = new Set((await db`SELECT key FROM drafts WHERE project = ${selfProject} AND catalog = ${catalogId} AND locale = ${locale}` as { key: string }[]).map(row => row.key));
  const texts: Record<string, { value: string; concern: Concern | null }> = Object.fromEntries(Object.entries(catalog.entries)
    .filter(([key, entry]) => entry.kind !== "local" && !stored.has(key) && isValidText(written[key]) && compatible(entry, written[key]))
    .map(([key]) => [key, { value: written[key]!, concern: null }]));
  if (!Object.keys(texts).length) return;
  // Where the English changed, a sentence that a person had changed in Schmäh makes way. They should hear about that.
  await markReplaced(db, selfProject, locale, texts, selfAuthor);
  const now = new Date().toISOString();
  const rows = Object.entries(texts).map(([key, { value, concern }]) => {
    const news = concern && concern.detail?.before !== value ? concern : null;
    return {
      project: selfProject, catalog: catalogId, locale, key, source_signature: entrySignature(catalog, key), value,
      reviewed: true, origin: "human", author: selfAuthor, updated_at: now, concern: news?.code ?? null, concern_detail: news?.detail ?? null,
      checked_at: news ? null : now, checked_by: news ? null : selfAuthor,
    };
  });
  for (const part of inParts(rows)) await db`INSERT INTO drafts ${db(part)} ON CONFLICT DO NOTHING`;
  await publishLocaleBundle(db, selfProject, selfChannel, catalogId, locale);
}

/**
 * Ensures Schmäh's own built-in catalog is registered in Postgres on startup,
 * carries over existing translations from earlier catalogs, publishes them for
 * the current build digest, and translates any newly added keys on the fly.
 * [commit] is the build's Git commit; recording it makes this catalog the project's latest.
 */
export async function syncSelfCatalog(
  db: SQL | undefined,
  translate?: ReturnType<typeof makeTranslator>,
  commit?: string,
) {
  if (!db) return;
  try {
    const catalog = createCatalog(selfEnglish);
    const serialized = canonical(catalog);
    const catalogId = sha(serialized);
    if (commit) await importCatalog(db, selfProject, catalog, commit);
    else await db`INSERT INTO catalogs (project, digest, data) VALUES (${selfProject}, ${catalogId}, ${serialized}::text::jsonb) ON CONFLICT DO NOTHING`;

    const locales = await localesOf(db, selfProject);
    // Before AI starts on any language, which can take minutes.
    for (const loc of locales) await fillSelfWritten(db, catalog, catalogId, loc.locale);
    for (const loc of locales) {
      if (loc.locale === catalog.sourceLocale) continue;
      // Carry over all compatible translations from previous catalogs immediately
      await translateSingleLocale(db, selfProject, selfChannel, catalog, catalogId, loc, translate);
    }
  } catch (err) {
    console.error("Self catalog sync failed:", err instanceof Error ? err.message : err);
  }
}
