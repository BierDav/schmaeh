import type { SQL } from "bun";
import type { LocaleContext, makeTranslator, TranslationInput } from "./ai";
import { getFederatedAccessToken, type GitProvider, type OAuthProviderConfig, type SessionRecord, type SessionUser } from "./auth";
import { fetchRepoCatalog } from "./git";
import { canonical, compatible, placeholders, wellFormed, type Catalog, type Messages } from "../packages/client/src/protocol";

const sha = (input: string) => new Bun.CryptoHasher("sha256").update(input).digest("hex");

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

export async function runProjectMaintenance(
  db: SQL,
  project: string,
  options: {
    auth?: OAuthProviderConfig;
    translate?: ReturnType<typeof makeTranslator>;
    session?: SessionRecord;
    forceTranslate?: boolean;
  },
): Promise<{ ok: boolean; summary: string }> {
  const [conn] = await db`SELECT project, provider, host, owner, repo, branch, catalog_path,
    auto_translate_enabled, created_by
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
      const locales = await db`SELECT locale, name, parent_locale, instructions, glossary
        FROM project_locales WHERE project = ${project} ORDER BY locale ASC` as {
          locale: string;
          name: string;
          parent_locale: string;
          instructions: string;
          glossary: Record<string, string>;
        }[];

      const translatableKeys = Object.entries(catalog.entries)
        .filter(([, entry]) => entry.kind !== "local")
        .map(([key]) => key);

      for (const loc of locales) {
        if (loc.locale === catalog.sourceLocale) continue;
        localesProcessed++;
        const existingRows = await db`SELECT key FROM drafts
          WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${loc.locale}` as { key: string }[];
        const existing = new Set(existingRows.map(r => r.key));
        const missing = translatableKeys.filter(k => !existing.has(k));
        if (!missing.length) continue;

        // 1. Reuse reviewed translation memory first
        const signatures = missing.map(k => entrySignature(catalog, k));
        const memory = await db`SELECT DISTINCT ON (key) key, value FROM drafts
          WHERE project = ${project} AND locale = ${loc.locale} AND reviewed AND source_signature = ANY(${signatures}::text[])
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
            reviewed: false,
          }));
        if (reusedRows.length) {
          await db`INSERT INTO drafts ${db(reusedRows)} ON CONFLICT DO NOTHING`;
          totalReused += reusedRows.length;
        }

        // 2. Chunked AI translation for novel missing keys
        const novel = missing.filter(k => !Object.hasOwn(reusedMap, k));
        if (!novel.length || !options.translate) continue;

        const localeContext: LocaleContext = {
          name: loc.name,
          parentLocale: loc.parent_locale || undefined,
          instructions: loc.instructions || undefined,
          glossary: loc.glossary && Object.keys(loc.glossary).length ? loc.glossary : undefined,
        };
        const chunks = chunkByNamespace(catalog, novel);
        for (const chunkKeys of chunks) {
          const inputs: TranslationInput[] = chunkKeys.map(key => {
            const entry = catalog.entries[key]!;
            if (entry.kind === "local") throw new Error("Unexpected local entry");
            return entry.kind === "icu"
              ? { key, source: entry.source, format: "icu" as const, args: entry.args }
              : { key, source: entry.source, format: entry.kind, placeholders: placeholders(entry.source) };
          });
          try {
            const output = await options.translate(catalog.sourceLocale, loc.locale, inputs, localeContext);
            const rows = chunkKeys.flatMap(key => {
              const candidate = output[key];
              return isValidText(candidate) && compatible(catalog.entries[key]!, candidate)
                ? [{ project, catalog: catalogId, locale: loc.locale, key, source_signature: entrySignature(catalog, key), value: candidate, reviewed: false }]
                : [];
            });
            if (rows.length) {
              await db`INSERT INTO drafts ${db(rows)} ON CONFLICT DO NOTHING`;
              totalDrafted += rows.length;
            }
          } catch {
            // Continue with remaining chunks so partial progress is preserved.
          }
        }
      }
    }

    const parts = [`Synced ${entryCount.toLocaleString()} entries (${foundPath})`];
    if (shouldTranslate && localesProcessed > 0) {
      parts.push(`drafted ${totalDrafted.toLocaleString()} AI + ${totalReused.toLocaleString()} reused across ${localesProcessed} locale(s)`);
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
  options: { auth?: OAuthProviderConfig; translate?: ReturnType<typeof makeTranslator> },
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
