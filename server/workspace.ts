/** The facts behind the report on the first screen: all projects and languages, and what happened lately. */
import type { SQL } from "bun";
import type { Problem } from "./problems";
import { isQueued, STALE_MINUTES } from "./maintenance";
import type { Concern, Origin } from "../shared/texts";
import { inOldVoice } from "./texts";

export type Run = { id: string; done: number; total: number; startedAt: string };
export type Trouble = { code: Problem; message: string; at: string | null; jobId?: string; failed?: number };
export type Example = { key: string; value: string; concern: Concern };

export type LanguageState = {
  locale: string;
  name: string;
  parentLocale: string;
  /** The instructions AI follows in this language. */
  voice: string;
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
  /** AI's texts from before the voice was last changed. */
  oldVoice: number;
  /** When AI wrote the newest text nobody has read. */
  lastWrittenAt: string | null;
  run: Run | null;
  /** AI comes to this language when it has finished another one. */
  queued: boolean;
  problem: Trouble | null;
};

export type ProjectState = {
  project: string;
  provider: "gitea" | "github";
  host: string;
  owner: string;
  repo: string;
  branch: string;
  /** Known by the hash of its file, with a blur hash to show until it has loaded. */
  icon: { blob: string; blurhash: string } | null;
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

export type LanguageChange = "added" | "voice" | "name" | "removed" | "back";
export type VoiceBefore = { name: string; parentLocale: string; instructions: string; glossary: Record<string, string> };
export type Happening =
  | { what: "text"; id: string; project: string; locale: string; language: string; key: string; value: string; origin: Origin; author: string | null; at: string }
  | { what: "run"; id: string; project: string; locale: string; language: string; written: number; carried: number; failed: number; status: string; rewrites: boolean; changed: number; problem: Problem | null; undoable: boolean; /** Everything it wrote was taken back. */ takenBack: boolean; at: string }
  | { what: "language"; how: LanguageChange; id: string; project: string; locale: string; language: string; author: string | null; before: VoiceBefore | null; /** It only brought back the voice from before the last change. */ undoes: boolean; at: string }
  | { what: "gone"; id: string; project: string; author: string | null; at: string }
  | { what: "fetched"; id: string; project: string; texts: number; first: boolean; at: string };

/** An app somebody disconnected. Everything it had is kept. */
export type Disconnected = { project: string; provider: string; owner: string; repo: string; languages: { locale: string; name: string }[]; author: string | null; at: string };

export type Workspace = {
  projects: ProjectState[];
  disconnected: Disconnected[];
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

/** How many of each kind of news a project keeps on its page. */
const LATELY = 8;

type Row = Record<string, any>;
const id = (row: Row) => `${row.project} ${row.locale}`;

export async function readWorkspace(db: SQL, subject: string): Promise<Workspace> {
  const latest = db`latest AS (
    SELECT DISTINCT ON (c.project) c.project, c.catalog, c.imported_at FROM catalog_commits c JOIN project_connections p USING (project) WHERE NOT c.branch
    ORDER BY c.project, c.imported_at DESC
  )`;
  const [connections, catalogs, languages, stats, examples, rejected, jobs, aside, changes, runs, fetches, voices, gone] = await Promise.all([
    db`SELECT project, i.blob, i.blurhash, provider, host, owner, repo, branch, auto_sync_enabled, auto_sync_interval_minutes, auto_translate_enabled,
      last_maintenance_at, last_maintenance_status, last_maintenance_summary, problem, synced_at FROM project_connections LEFT JOIN project_icons i USING (project) ORDER BY project`,
    db`WITH ${latest} SELECT * FROM latest`,
    db`SELECT project, locale, name, parent_locale, instructions, glossary, removed_at FROM project_locales ORDER BY parent_locale <> '', name, locale`,
    db`WITH ${latest} SELECT d.project, d.locale, count(*)::int AS stored, max(d.updated_at) FILTER (WHERE d.origin = 'ai' AND d.checked_at IS NULL) AS last_at,
        count(*) FILTER (WHERE ${inOldVoice(db)})::int AS old_voice,
        count(*) FILTER (WHERE d.origin = 'ai')::int AS by_ai, count(*) FILTER (WHERE d.origin IN ('human', 'cli'))::int AS by_people,
        count(*) FILTER (WHERE d.origin = 'ai' AND d.checked_at IS NULL)::int AS unseen,
        count(*) FILTER (WHERE d.checked_at IS NULL AND d.concern IS NOT NULL)::int AS odd
      FROM drafts d JOIN latest USING (project, catalog) LEFT JOIN project_locales l ON l.project = d.project AND l.locale = d.locale
      GROUP BY d.project, d.locale`,
    db`WITH ${latest} SELECT * FROM (
        SELECT d.project, d.locale, d.key, d.value, d.concern, d.concern_detail,
          row_number() OVER (PARTITION BY d.project, d.locale ORDER BY d.key COLLATE "C") AS nth
        FROM drafts d JOIN latest USING (project, catalog)
        WHERE d.checked_at IS NULL AND d.concern IS NOT NULL
      ) odd WHERE nth <= 3 ORDER BY nth`,
    db`WITH ${latest} SELECT r.project, r.locale, count(*)::int AS amount FROM rejected_texts r JOIN latest USING (project, catalog)
      WHERE NOT EXISTS (SELECT 1 FROM drafts d WHERE d.project = r.project AND d.catalog = r.catalog AND d.locale = r.locale AND d.key = r.key)
      GROUP BY r.project, r.locale`,
    db`SELECT DISTINCT ON (project, locale) id, project, locale, status, total_keys, completed_keys, failed_keys, message, problem, started_at, updated_at, finished_at,
        updated_at < now() - make_interval(mins => ${STALE_MINUTES}) AS stale
      FROM translation_jobs WHERE NOT pushed ORDER BY project, locale, started_at DESC`,
    db`SELECT item, amount FROM set_aside WHERE subject = ${subject}`,
    // The newest few of every project: one busy app must not push the others out of their own pages.
    db`SELECT c.*, c.id::text AS id, COALESCE(l.name, c.locale) AS language FROM project_connections p
      CROSS JOIN LATERAL (SELECT id, project, locale, key, value, origin, author, changed_at FROM text_changes
        WHERE project = p.project AND undone_at IS NULL AND origin <> 'ai' ORDER BY id DESC LIMIT ${LATELY}) c
      LEFT JOIN project_locales l ON l.project = c.project AND l.locale = c.locale`,
    db`SELECT j.*, COALESCE(NULLIF(j.locale_name, ''), j.locale) AS language,
        (SELECT count(*)::int FROM text_changes c WHERE c.job_id = j.id) AS changed,
        EXISTS (SELECT 1 FROM text_changes c JOIN drafts d USING (project, catalog, locale, key)
          WHERE c.job_id = j.id AND c.undone_at IS NULL AND d.value = c.value
            AND NOT EXISTS (SELECT 1 FROM drafts o WHERE o.project = c.project AND o.locale = c.locale AND o.key = c.key AND o.value = c.value AND o.checked_at IS NOT NULL
              AND (o.catalog = c.catalog OR (o.reviewed AND o.updated_at = c.changed_at)))) AS undoable,
        EXISTS (SELECT 1 FROM text_changes c WHERE c.job_id = j.id AND c.undone_at IS NOT NULL) AS taken_back
      FROM project_connections p CROSS JOIN LATERAL (SELECT id, project, locale, locale_name, status, completed_keys, reused_keys, failed_keys, rewrites, problem, started_at, finished_at
        FROM translation_jobs WHERE project = p.project AND status <> 'running' ORDER BY started_at DESC LIMIT ${LATELY}) j`,
    db`SELECT c.project, c.catalog, c.git_commit, c.imported_at,
        NOT EXISTS (SELECT 1 FROM catalog_commits o WHERE o.project = c.project AND NOT o.branch AND o.imported_at < c.imported_at) AS first FROM project_connections p
      CROSS JOIN LATERAL (SELECT project, catalog, git_commit, imported_at FROM (
          SELECT *, lag(catalog) OVER (ORDER BY imported_at) AS before FROM catalog_commits WHERE project = p.project AND NOT branch) all_commits
        -- A commit that left the texts alone is no news.
        WHERE before IS DISTINCT FROM catalog ORDER BY imported_at DESC LIMIT 2) c`,
    db`SELECT c.*, c.id::text AS id, COALESCE(l.name, c.locale) AS language FROM project_connections p
      CROSS JOIN LATERAL (SELECT * FROM language_changes WHERE project = p.project ORDER BY id DESC LIMIT ${LATELY}) c
      LEFT JOIN project_locales l ON l.project = c.project AND l.locale = c.locale`,
    db`SELECT project, connection->>'provider' AS provider, connection->>'owner' AS owner, connection->>'repo' AS repo, author, disconnected_at FROM disconnected_projects d
      -- An app without texts, such as one that could not be connected, has nothing to come back to.
      WHERE EXISTS (SELECT 1 FROM catalogs c WHERE c.project = d.project) ORDER BY disconnected_at DESC`,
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
    const states = [...configured.filter(row => !row.removed_at), ...others.map(row => ({ project, locale: row.locale, name: row.locale, parent_locale: "", instructions: "" }))].map((row): LanguageState => {
      const stat = statOf.get(id(row));
      const job = jobOf.get(id(row));
      const missing = Math.max(0, (size?.texts ?? 0) - Number(stat?.stored ?? 0));
      const running = job?.status === "running" && !job.stale;
      const failedRun = job && !running && missing > 0 && (job.status === "error" || job.status === "running" || job.problem);
      return {
        locale: row.locale, name: row.name, parentLocale: row.parent_locale || "", voice: row.instructions ?? "",
        missing, rejected: rejectedOf.get(id(row)) ?? 0,
        unseen: Number(stat?.unseen ?? 0), odd: Number(stat?.odd ?? 0),
        examples: examples!.filter(item => id(item) === id(row)).map(item => ({
          key: item.key, value: item.value,
          concern: { code: item.concern, detail: (typeof item.concern_detail === "string" ? JSON.parse(item.concern_detail) : item.concern_detail) ?? {} },
        })),
        byAi: Number(stat?.by_ai ?? 0), byPeople: Number(stat?.by_people ?? 0), oldVoice: Number(stat?.old_voice ?? 0), lastWrittenAt: stat?.last_at ?? null,
        run: running ? { id: job.id, done: job.completed_keys, total: job.total_keys, startedAt: job.started_at } : null,
        queued: !running && isQueued(project, row.locale),
        problem: failedRun ? {
          code: job.status === "running" ? "interrupted" : job.problem ?? "unknown", message: job.message,
          at: job.finished_at ?? job.updated_at, jobId: job.id, failed: job.failed_keys,
        } : null,
      };
    });
    const busy = conn.last_maintenance_status === "running";
    return {
      project, provider: conn.provider, host: conn.host, owner: conn.owner, repo: conn.repo, branch: conn.branch,
      icon: conn.blob ? { blob: conn.blob, blurhash: conn.blurhash } : null,
      texts: size?.texts ?? null, sourceLocale: size?.sourceLocale ?? "en",
      fetchedAt: conn.synced_at ?? catalog?.imported_at ?? null,
      fetching: busy && /^Syncing/.test(conn.last_maintenance_summary ?? ""),
      schedule: { on: conn.auto_sync_enabled, minutes: conn.auto_sync_interval_minutes, translates: conn.auto_translate_enabled },
      problem: conn.problem ? { code: conn.problem, message: conn.last_maintenance_summary ?? "", at: conn.last_maintenance_at } : null,
      languages: states,
      removed: configured.filter(row => row.removed_at).map(row => ({ locale: row.locale, name: row.name })),
    };
  }));

  /** Whether a change of a voice brought back the one before the last change. */
  const undoes = (row: Row): boolean => {
    if (row.what !== "voice") return false;
    const all = voices!.filter(item => item.what === "voice" && id(item) === id(row)), at = all.indexOf(row);
    const sound = (voice?: Row) => voice && { instructions: voice.instructions ?? "", glossary: voice.glossary ?? {}, parent: voice.parentLocale ?? voice.parent_locale ?? "" };
    const after = sound(at ? all[at - 1]!.before : languages!.find(item => id(item) === id(row)));
    return Boolean(all[at + 1]?.before) && Bun.deepEquals(after, sound(all[at + 1]!.before));
  };
  const lately: Happening[] = [
    ...changes!.map((row): Happening => ({ what: "text", id: row.id, project: row.project, locale: row.locale, language: row.language, key: row.key, value: row.value, origin: row.origin, author: row.author, at: row.changed_at })),
    ...runs!.map((row): Happening => ({ what: "run", id: row.id, project: row.project, locale: row.locale, language: row.language, written: Math.max(0, row.completed_keys - row.reused_keys), carried: row.reused_keys, failed: row.failed_keys, status: row.status, rewrites: row.rewrites, changed: row.changed, problem: row.problem, undoable: row.undoable, takenBack: row.taken_back && !row.undoable, at: row.finished_at ?? row.started_at })),
    ...voices!.map((row): Happening => ({ what: "language", how: row.what, id: row.id, project: row.project, locale: row.locale, language: row.language, author: row.author, before: row.before, undoes: undoes(row), at: row.changed_at })),
    ...await Promise.all(fetches!.map(async (row): Promise<Happening> => ({ what: "fetched", id: row.git_commit, project: row.project, texts: (await countTexts(db, row.project, row.catalog)).texts, first: row.first, at: row.imported_at }))),
    ...gone!.map((row): Happening => ({ what: "gone", id: row.project, project: row.project, author: row.author, at: row.disconnected_at })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const disconnected = gone!.map((row): Disconnected => ({
    project: row.project, provider: row.provider, owner: row.owner, repo: row.repo, author: row.author, at: row.disconnected_at,
    languages: languages!.filter(item => item.project === row.project && !item.removed_at).map(item => ({ locale: item.locale, name: item.name })),
  }));
  return { projects, disconnected, setAside: Object.fromEntries(aside!.map(row => [row.item, row.amount])), lately };
}

export async function noteLanguage(db: SQL, project: string, locale: string, what: LanguageChange, author: string | null, before?: VoiceBefore) {
  await db`INSERT INTO language_changes (project, locale, what, author, before) VALUES (${project}, ${locale}, ${what}, ${author}, ${before ? JSON.stringify(before) : null}::text::jsonb)`;
}

export async function putAside(db: SQL, subject: string, item: string, amount: number | null) {
  if (amount === null) await db`DELETE FROM set_aside WHERE subject = ${subject} AND item = ${item}`;
  else {
    await db`INSERT INTO set_aside (subject, item, amount) VALUES (${subject}, ${item}, ${amount})
      ON CONFLICT (subject, item) DO UPDATE SET amount = excluded.amount, set_at = now()`;
  }
}
