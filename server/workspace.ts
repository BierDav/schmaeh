/** The facts behind the report on the first screen: all projects and languages, and what happened lately. */
import type { SQL } from "bun";
import type { Problem } from "./problems";
import { STALE_MINUTES } from "./maintenance";
import type { Concern, Origin } from "../shared/texts";

export type Run = { id: string; done: number; total: number; startedAt: string };
export type Trouble = { code: Problem; message: string; at: string | null; jobId?: string; failed?: number };
export type Example = { key: string; value: string; concern: Concern };

export type LanguageState = {
  locale: string;
  name: string;
  parentLocale: string;
  missing: number;
  /** Missing texts that AI tried and got wrong. */
  rejected: number;
  /** Texts AI wrote and nobody has looked at, and how many of those look odd. */
  unseen: number;
  odd: number;
  examples: Example[];
  /** How many texts came from AI and from people; the rest is from before this was recorded. */
  byAi: number;
  byPeople: number;
  lastWrittenAt: string | null;
  run: Run | null;
  problem: Trouble | null;
};

export type ProjectState = {
  project: string;
  provider: "gitea" | "github";
  host: string;
  owner: string;
  repo: string;
  branch: string;
  /** How many texts the app has; null before they were fetched for the first time. */
  texts: number | null;
  sourceLocale: string;
  fetchedAt: string | null;
  fetching: boolean;
  schedule: { on: boolean; minutes: number; translates: boolean };
  problem: Trouble | null;
  languages: LanguageState[];
  /** Languages someone removed; their texts and voice are kept. */
  removed: { locale: string; name: string }[];
};

export type Happening =
  | { what: "text"; id: string; project: string; locale: string; language: string; key: string; value: string; origin: Origin; author: string | null; at: string }
  | { what: "run"; id: string; project: string; locale: string; language: string; written: number; failed: number; status: string; problem: Problem | null; undoable: boolean; at: string };

export type Workspace = {
  projects: ProjectState[];
  /** Report items this person put off, with how much there was of each. */
  setAside: Record<string, number>;
  lately: Happening[];
};

// A catalog never changes, so counting its texts once is enough.
const counted = new Map<string, { sourceLocale: string; texts: number }>();
async function countTexts(db: SQL, project: string, digest: string) {
  const known = counted.get(digest);
  if (known) return known;
  const [row] = await db`SELECT data->>'sourceLocale' AS source_locale,
    (SELECT count(*)::int FROM jsonb_each(data->'entries') WHERE value->>'kind' <> 'local') AS texts
    FROM catalogs WHERE project = ${project} AND digest = ${digest}`;
  const result = { sourceLocale: (row?.source_locale as string) ?? "en", texts: Number(row?.texts ?? 0) };
  if (counted.size > 500) counted.clear();
  if (row) counted.set(digest, result);
  return result;
}

type Row = Record<string, any>;
const id = (row: Row) => `${row.project} ${row.locale}`;

export async function readWorkspace(db: SQL, subject: string): Promise<Workspace> {
  const latest = db`latest AS (
    SELECT DISTINCT ON (c.project) c.project, c.catalog, c.imported_at FROM catalog_commits c JOIN project_connections p USING (project)
    ORDER BY c.project, c.imported_at DESC
  )`;
  const [connections, catalogs, languages, stats, examples, rejected, jobs, aside, changes, runs] = await Promise.all([
    db`SELECT project, provider, host, owner, repo, branch, auto_sync_enabled, auto_sync_interval_minutes, auto_translate_enabled,
      last_maintenance_at, last_maintenance_status, last_maintenance_summary, problem, synced_at FROM project_connections ORDER BY project`,
    db`WITH ${latest} SELECT * FROM latest`,
    db`SELECT project, locale, name, parent_locale, removed_at FROM project_locales ORDER BY parent_locale <> '', name, locale`,
    db`WITH ${latest} SELECT d.project, d.locale, count(*)::int AS stored, max(d.updated_at) AS last_at,
        count(*) FILTER (WHERE d.origin = 'ai')::int AS by_ai, count(*) FILTER (WHERE d.origin IN ('human', 'cli'))::int AS by_people,
        count(*) FILTER (WHERE d.origin = 'ai' AND d.checked_at IS NULL)::int AS unseen,
        count(*) FILTER (WHERE d.origin = 'ai' AND d.checked_at IS NULL AND d.concern IS NOT NULL)::int AS odd
      FROM drafts d JOIN latest USING (project, catalog) GROUP BY d.project, d.locale`,
    db`WITH ${latest} SELECT * FROM (
        SELECT d.project, d.locale, d.key, d.value, d.concern, d.concern_detail,
          row_number() OVER (PARTITION BY d.project, d.locale ORDER BY d.concern = 'ambiguous', length(d.value)) AS nth
        FROM drafts d JOIN latest USING (project, catalog)
        WHERE d.origin = 'ai' AND d.checked_at IS NULL AND d.concern IS NOT NULL
      ) odd WHERE nth <= 3 ORDER BY nth`,
    db`WITH ${latest} SELECT r.project, r.locale, count(*)::int AS amount FROM rejected_texts r JOIN latest USING (project, catalog)
      WHERE NOT EXISTS (SELECT 1 FROM drafts d WHERE d.project = r.project AND d.catalog = r.catalog AND d.locale = r.locale AND d.key = r.key)
      GROUP BY r.project, r.locale`,
    db`SELECT DISTINCT ON (project, locale) id, project, locale, status, total_keys, completed_keys, failed_keys, message, problem, started_at, updated_at, finished_at,
        updated_at < now() - make_interval(mins => ${STALE_MINUTES}) AS stale
      FROM translation_jobs ORDER BY project, locale, started_at DESC`,
    db`SELECT item, amount FROM set_aside WHERE subject = ${subject}`,
    db`SELECT c.id::text, c.project, c.locale, c.key, c.value, c.origin, c.author, c.changed_at, COALESCE(l.name, c.locale) AS language
      FROM text_changes c JOIN project_connections p USING (project) LEFT JOIN project_locales l ON l.project = c.project AND l.locale = c.locale
      WHERE c.undone_at IS NULL AND c.origin <> 'ai' ORDER BY c.id DESC LIMIT 12`,
    db`SELECT j.id, j.project, j.locale, COALESCE(NULLIF(j.locale_name, ''), j.locale) AS language, j.status, j.completed_keys, j.reused_keys, j.failed_keys, j.problem, j.started_at, j.finished_at,
        EXISTS (SELECT 1 FROM text_changes c WHERE c.job_id = j.id AND c.undone_at IS NULL) AS undoable
      FROM translation_jobs j JOIN project_connections p USING (project) WHERE j.status <> 'running' ORDER BY j.started_at DESC LIMIT 12`,
  ]) as Row[][];

  const catalogOf = new Map(catalogs!.map(row => [row.project as string, row]));
  const statOf = new Map(stats!.map(row => [id(row), row]));
  const rejectedOf = new Map(rejected!.map(row => [id(row), Number(row.amount)]));
  const jobOf = new Map(jobs!.map(row => [id(row), row]));

  const projects = await Promise.all(connections!.map(async (conn): Promise<ProjectState> => {
    const project = conn.project as string;
    const catalog = catalogOf.get(project);
    const size = catalog && await countTexts(db, project, catalog.catalog);
    const configured = languages!.filter(row => row.project === project);
    // Texts saved through the command line may be in a language nobody configured.
    const others = stats!.filter(row => row.project === project && !configured.some(item => item.locale === row.locale));
    const states = [...configured.filter(row => !row.removed_at), ...others.map(row => ({ project, locale: row.locale, name: row.locale, parent_locale: "" }))].map((row): LanguageState => {
      const stat = statOf.get(id(row));
      const job = jobOf.get(id(row));
      const missing = Math.max(0, (size?.texts ?? 0) - Number(stat?.stored ?? 0));
      const running = job?.status === "running" && !job.stale;
      const failedRun = job && !running && missing > 0 && (job.status === "error" || job.status === "running" || job.problem);
      return {
        locale: row.locale, name: row.name, parentLocale: row.parent_locale || "",
        missing, rejected: rejectedOf.get(id(row)) ?? 0,
        unseen: Number(stat?.unseen ?? 0), odd: Number(stat?.odd ?? 0),
        examples: examples!.filter(item => id(item) === id(row)).map(item => ({
          key: item.key, value: item.value,
          concern: { code: item.concern, detail: (typeof item.concern_detail === "string" ? JSON.parse(item.concern_detail) : item.concern_detail) ?? {} },
        })),
        byAi: Number(stat?.by_ai ?? 0), byPeople: Number(stat?.by_people ?? 0), lastWrittenAt: stat?.last_at ?? null,
        run: running ? { id: job.id, done: job.completed_keys, total: job.total_keys, startedAt: job.started_at } : null,
        problem: failedRun ? {
          code: job.status === "running" ? "interrupted" : job.problem ?? "unknown", message: job.message,
          at: job.finished_at ?? job.updated_at, jobId: job.id, failed: job.failed_keys,
        } : null,
      };
    });
    const busy = conn.last_maintenance_status === "running";
    return {
      project, provider: conn.provider, host: conn.host, owner: conn.owner, repo: conn.repo, branch: conn.branch,
      texts: size?.texts ?? null, sourceLocale: size?.sourceLocale ?? "en",
      fetchedAt: conn.synced_at ?? catalog?.imported_at ?? null,
      fetching: busy && /^Syncing/.test(conn.last_maintenance_summary ?? ""),
      schedule: { on: conn.auto_sync_enabled, minutes: conn.auto_sync_interval_minutes, translates: conn.auto_translate_enabled },
      problem: conn.problem ? { code: conn.problem, message: conn.last_maintenance_summary ?? "", at: conn.last_maintenance_at } : null,
      languages: states,
      removed: configured.filter(row => row.removed_at).map(row => ({ locale: row.locale, name: row.name })),
    };
  }));

  const lately: Happening[] = [
    ...changes!.map((row): Happening => ({ what: "text", id: row.id, project: row.project, locale: row.locale, language: row.language, key: row.key, value: row.value, origin: row.origin, author: row.author, at: row.changed_at })),
    ...runs!.map((row): Happening => ({ what: "run", id: row.id, project: row.project, locale: row.locale, language: row.language, written: Math.max(0, row.completed_keys - row.reused_keys), failed: row.failed_keys, status: row.status, problem: row.problem, undoable: row.undoable, at: row.finished_at ?? row.started_at })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 14);

  return { projects, setAside: Object.fromEntries(aside!.map(row => [row.item, row.amount])), lately };
}

export async function putAside(db: SQL, subject: string, item: string, amount: number | null) {
  if (amount === null) await db`DELETE FROM set_aside WHERE subject = ${subject} AND item = ${item}`;
  else {
    await db`INSERT INTO set_aside (subject, item, amount) VALUES (${subject}, ${item}, ${amount})
      ON CONFLICT (subject, item) DO UPDATE SET amount = excluded.amount, set_at = now()`;
  }
}
