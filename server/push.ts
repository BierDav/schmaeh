/** `texts.push`: puts one version of an app live with its translations, all or nothing, and says what an agent has to know for that. */
import type { SQL } from "bun";
import { emitProjectEvent } from "./events";
import { carryOver, carryOverAll, localesOf } from "./maintenance";
import {
  channelOf, currentVoice, entrySignature, importCatalog, isValidText, liveUnapproved, loadCatalog, loadVoice, lockLanguage, mainCatalogId, markReplaced, publishLocaleBundle, writeTexts, type Voice,
} from "./texts";
import { compatible, placeholders, type Catalog } from "../packages/client/src/protocol";
import { concernAbout, placeOf, type Concern, type Origin } from "../shared/texts";

export type Push = {
  project: string; locale: string; catalog: Catalog; commit: string; messages: Record<string, unknown>;
  /** The catalog is the app's main version from now on, not a branch's. */
  main: boolean;
  /** Only say what would happen. */
  dryRun: boolean;
  /** Keys whose text may be replaced although a person wrote or read it, or the app's main version has it. */
  replace: string[];
  allowMissing: boolean;
};

type Near = { key: string; source: string; translation: string };
export type Pushed = {
  catalog: string;
  published: boolean;
  /** Takes everything back with `jobs undo`. */
  job: string | null;
  texts: number; written: number;
  /** Texts that said something else before, in this version or one it has them from. */
  changed: { key: string; before: string; now: string; /** The main version of the app says it too from now on. */ alsoOnMain: boolean }[];
  /** Written, but worth a second look. */
  concerns: ({ key: string } & Concern)[];
  problems: { key: string; problem: string }[];
  conflicts: { key: string; source: string; current: string; yours: string; why: string }[];
  missingCount: number;
  missing: { key: string; source: string; context?: string; args?: unknown; /** What the text was before its English changed. */ before?: { source: string; translation: string } }[];
  /** What the texts around the missing ones say. */
  nearby: Record<string, Near[]>;
  voice: Pick<Voice, "name" | "instructions" | "glossary">;
};

const SHOWN = 500, NEARBY = 8;
const some = (keys: { key: string }[]) => `${keys.slice(0, 20).map(item => item.key).join(", ")}${keys.length > 20 ? " …" : ""}`;

/** Why nothing was published, for people and agents who only see this sentence. */
export function reasonFor({ problems, conflicts, missing, missingCount }: Pushed): string {
  return ["Nothing was published.",
    problems.length && `Wrong: ${problems.slice(0, 20).map(item => `${item.key} (${item.problem})`).join(", ")}${problems.length > 20 ? " …" : ""}.`,
    conflicts.length && `Already translated: ${some(conflicts)}. Leave them out, or name them in --replace if yours are better.`,
    missingCount && `${missingCount} without a translation: ${some(missing)}. Add them, or use --allow-missing to leave them in the source language.`,
    "--dry-run shows the details.",
  ].filter(Boolean).join(" ");
}

/** Ends the transaction of a push that publishes nothing. */
class Nothing extends Error { constructor(readonly report: Pushed) { super("Nothing to publish"); } }

/** Undefined for a language the project does not have. */
export async function push(db: SQL, input: Push): Promise<Pushed | undefined> {
  const { project, locale, catalog } = input;
  if (!(await localesOf(db, project)).some(item => item.locale === locale)) return undefined;
  let report: Pushed;
  try {
    report = await db.begin(tx => run(tx, input)) as Pushed;
  } catch (cause) {
    if (cause instanceof Nothing) return cause.report;
    throw cause;
  }
  // The app's other languages do not start this version in the source language either.
  await carryOverAll(db, project, catalog, report.catalog);
  emitProjectEvent(project, { type: "overview", locale });
  emitProjectEvent(project, { type: "drafts", locale });
  return report;
}

type Row = { key: string; value: string; origin: Origin | null; checked_at: Date | null };

async function run(tx: SQL, { project, locale, catalog, commit, messages, main, dryRun, replace, allowMissing }: Push): Promise<Pushed> {
  const channel = await channelOf(tx, project), voice = await loadVoice(tx, project, locale);
  const before = await mainCatalogId(tx, project);
  const id = await importCatalog(tx, project, catalog, commit, !main);
  await lockLanguage(tx, project, locale);
  // Another main version may have come in while this waited.
  const mainId = main ? before : await mainCatalogId(tx, project);
  await carryOver(tx, project, channel, catalog, id, locale);
  const read = async (digest: string) => new Map((await tx`SELECT key, value, origin, checked_at FROM drafts
    WHERE project = ${project} AND catalog = ${digest} AND locale = ${locale}
      AND (reviewed OR (catalog, key, value) IN (${liveUnapproved(tx, project, locale)}))` as Row[]).map(row => [row.key, row]));
  const now = await read(id), mainCatalog = mainId && mainId !== id ? await loadCatalog(tx, project, mainId) : undefined;
  const onMain = mainId === id ? now : mainId ? await read(mainId) : new Map<string, Row>();
  /** Whether the main version has the same text translated. Then it is no new text, and every version should say the same. */
  const shared = (key: string) => onMain.has(key) && (!mainCatalog || (Object.hasOwn(mainCatalog.entries, key) && entrySignature(mainCatalog, key) === entrySignature(catalog, key)));

  const report: Pushed = {
    catalog: id, published: false, job: null, texts: 0, written: 0, changed: [], concerns: [], problems: [], conflicts: [], missingCount: 0, missing: [], nearby: {},
    voice: { name: voice.name, instructions: voice.instructions, glossary: voice.glossary },
  };
  const texts: Record<string, { value: string; reviewed: boolean; concern: Concern | null }> = Object.create(null);
  const corrected: typeof texts = Object.create(null);
  for (const [key, value] of Object.entries(messages)) {
    const entry = Object.hasOwn(catalog.entries, key) ? catalog.entries[key]! : undefined;
    if (!entry || entry.kind === "local") { report.problems.push({ key, problem: "the catalog has no such text" }); continue; }
    if (!isValidText(value) || !value.trim()) { report.problems.push({ key, problem: "no text" }); continue; }
    if (!compatible(entry, value)) {
      report.problems.push({ key, problem: entry.kind === "icu" ? "must keep the arguments and forms of its ICU pattern" : `must have exactly these placeholders: ${placeholders(entry.source).map(name => `{{ ${name} }}`).join(" ") || "none"}` });
      continue;
    }
    const current = now.get(key);
    if (current?.value === value) continue;
    if (current && !replace.includes(key)) {
      const why = shared(key) ? "The main version of the app has this text, and its source did not change." : current.origin !== "ai" ? "A person wrote it." : current.checked_at ? "A person has read and kept it." : "";
      if (why) { report.conflicts.push({ key, source: entry.source, current: current.value, yours: value, why }); continue; }
    }
    texts[key] = { value, reviewed: true, concern: concernAbout(key, entry, value, voice, catalog.sourceLocale) };
    // A correction of a text that did not change is one for every version. Otherwise the merge would bring back the old one.
    const alsoOnMain = !main && shared(key);
    if (alsoOnMain && mainCatalog) corrected[key] = texts[key]!;
    if (current) report.changed.push({ key, before: current.value, now: value, alsoOnMain });
  }

  const all = Object.keys(catalog.entries).filter(key => catalog.entries[key]!.kind !== "local");
  const missing = all.filter(key => !now.has(key) && !Object.hasOwn(texts, key)).sort();
  report.written = Object.keys(texts).length;
  report.texts = all.length - missing.length;
  report.missingCount = missing.length;
  report.missing = missing.slice(0, SHOWN).map(key => {
    const { kind: _, ...entry } = catalog.entries[key] as Exclude<Catalog["entries"][string], { kind: "local" }>;
    const old = mainCatalog && Object.hasOwn(mainCatalog.entries, key) ? mainCatalog.entries[key] : undefined, translation = onMain.get(key)?.value;
    return { key, ...entry, ...(old && old.kind !== "local" && translation ? { before: { source: old.source, translation } } : {}) };
  });
  const places = new Set(report.missing.map(item => placeOf(item.key)));
  for (const key of all) {
    const entry = catalog.entries[key]!, place = placeOf(key), translation = texts[key]?.value ?? now.get(key)?.value;
    if (entry.kind === "local" || !translation || !places.has(place) || (report.nearby[place]?.length ?? 0) >= NEARBY) continue;
    (report.nearby[place] ??= []).push({ key, source: entry.source, translation });
  }

  report.concerns = Object.entries(texts).flatMap(([key, { concern }]) => (concern ? [{ key, ...concern }] : []));
  if (dryRun || report.problems.length || report.conflicts.length || (missing.length && !allowMissing)) throw new Nothing(report);

  if (report.written) {
    report.job = crypto.randomUUID();
    await tx`INSERT INTO translation_jobs (id, project, locale, locale_name, status, total_keys, completed_keys, message, finished_at, pushed)
      VALUES (${report.job}, ${project}, ${locale}, ${voice.name}, 'completed', ${report.written}, ${report.written}, ${`An agent published ${report.written.toLocaleString("en")} texts${main ? "" : " for a branch"}`}, now(), true)`;
    await markReplaced(tx, project, locale, texts);
    const by = { origin: "ai" as const, author: null, jobId: report.job, voice: await currentVoice(tx, project, locale) };
    await writeTexts(tx, { project, catalogId: id, catalog, locale }, texts, by);
    if (Object.keys(corrected).length) {
      await writeTexts(tx, { project, catalogId: mainId!, catalog: mainCatalog!, locale }, corrected, by);
      await publishLocaleBundle(tx, project, channel, mainId!, locale, { drafts: false });
    }
  }
  await publishLocaleBundle(tx, project, channel, id, locale, { drafts: false });
  return { ...report, published: true };
}
