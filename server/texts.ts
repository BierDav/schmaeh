/**
 * Single texts: who wrote them, what looks odd, finding them by what people saw, checking and undoing.
 * Every write to `drafts` that changes what an app shows goes through here, so that nothing is lost.
 */
import type { SQL } from "bun";
import type { LocaleContext, TranslationInput } from "./ai";
import type { Translator } from "./settings";
import { canonical, compatible, placeholders, wellFormed, type Bundle, type Catalog, type Entry, type Messages } from "../packages/client/src/protocol";
import { trialAfter, type Scene, type SceneText } from "../shared/scene";
import { concernAbout, loosely, matchSeen, partsOf, placeOf, sampleKeys, type Concern, type Origin, type Text } from "../shared/texts";

export const sha = (input: string) => new Bun.CryptoHasher("sha256").update(input).digest("hex");
export type Writer = { origin: Origin; author: string | null; jobId?: string; /** For AI: voiceMark of the voice it was given. */ voice?: string | null };

/** Tells voices apart, so that AI's texts count as written in the old voice only when it really was another one. */
export const voiceMark = (db: SQL) => db`md5(l.instructions || chr(10) || l.glossary::text)`;
/** Whether AI wrote draft d before the voice of language l was changed to what it is. */
export const inOldVoice = (db: SQL) => db`(d.origin = 'ai' AND CASE WHEN d.voice IS NULL THEN d.updated_at < l.voice_changed_at ELSE d.voice <> ${voiceMark(db)} END)`;
export async function currentVoice(db: SQL, project: string, locale: string): Promise<string | null> {
  const [row] = await db`SELECT ${voiceMark(db)} AS mark FROM project_locales l WHERE project = ${project} AND locale = ${locale}`;
  return (row?.mark as string) ?? null;
}
/** Call before a voice changes: remembers which one the texts so far were written in. */
export async function stampVoice(db: SQL, project: string, locale: string) {
  await db`UPDATE drafts d SET voice = ${voiceMark(db)} FROM project_locales l
    WHERE l.project = ${project} AND l.locale = ${locale} AND d.project = l.project AND d.locale = l.locale
      AND d.origin = 'ai' AND d.voice IS NULL AND (l.voice_changed_at IS NULL OR d.updated_at >= l.voice_changed_at)`;
}
export type Voice = { locale: string; name: string; parentLocale: string; instructions: string; glossary: Record<string, string> };

export function entrySignature(catalog: Catalog, key: string) {
  // Adding a note must not invalidate an existing translation.
  const entry = { ...catalog.entries[key]! };
  if (entry.kind !== "local") delete entry.context;
  return sha(canonical({ key, sourceLocale: catalog.sourceLocale, entry }));
}

export function isValidText(input: unknown): input is string {
  return typeof input === "string" && input.length <= 16_384 && !input.includes("\0") && wellFormed(input);
}

export function translationInput(key: string, entry: Entry): TranslationInput {
  if (entry.kind === "local") throw new Error("Unexpected local entry");
  const { source, context } = entry;
  return entry.kind === "icu"
    ? { key, source, context, format: "icu", args: entry.args }
    : { key, source, context, format: entry.kind, placeholders: placeholders(source) };
}

/** Runs [task] in a transaction: the one [db] is already in, or a new one. */
export const together = <T>(db: SQL, task: (tx: SQL) => Promise<T>): Promise<T> => ("savepoint" in db ? task(db) : db.begin(task)) as Promise<T>;
/** One change of a language at a time, until the transaction ends. Otherwise the slower of two saves publishes without the other's texts. */
export const lockLanguage = (tx: SQL, project: string, locale: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([project, locale])}::text, 0))`;
/** PostgreSQL takes 65,535 values per statement, and a row of `drafts` has 15. */
export function* inParts<T>(all: T[], size = 1000) { for (let i = 0; i < all.length; i += size) yield all.slice(i, i + size); }

/** Stores a catalog. It becomes the project's latest one, unless it only belongs to a [branch]. */
export async function importCatalog(db: SQL, project: string, catalog: Catalog, commit: string, branch = false): Promise<string> {
  const serialized = canonical(catalog), id = sha(serialized);
  await together(db, async tx => {
    const before = await mainCatalogId(tx, project);
    await tx`INSERT INTO catalogs (project, digest, data) VALUES (${project}, ${id}, ${serialized}::text::jsonb) ON CONFLICT DO NOTHING`;
    // A branch's commit that is now the main version's. One that was the latest before stays where it was, as when an old pipeline runs again.
    const news = await tx`INSERT INTO catalog_commits AS c (project, catalog, git_commit, branch) VALUES (${project}, ${id}, ${commit}, ${branch})
      ON CONFLICT (project, catalog, git_commit) DO UPDATE SET branch = false, imported_at = now()
      WHERE c.branch AND NOT excluded.branch
      RETURNING catalog`;
    if (before && before !== id && (branch || news.length)) await takeCorrections(tx, project, before, id);
  });
  return id;
}

/** Whether a catalog of [project] was only ever imported for a branch, and when it was last the main version or, without that, a branch's. */
export const versionsOf = (db: SQL, project: string) => db`SELECT catalog, bool_and(branch) AS branch, COALESCE(max(imported_at) FILTER (WHERE NOT branch), max(imported_at)) AS imported_at FROM catalog_commits WHERE project = ${project} GROUP BY catalog`;
/** What is live without anybody's approval. Drafts that are neither approved nor live stay where they are. */
export const liveUnapproved = (db: SQL, project: string, locale: string) => db`SELECT r.catalog, m.key, m.value FROM releases r JOIN bundles b USING (project, channel, catalog, locale, digest), jsonb_each_text(b.body::jsonb->'messages') m
  WHERE r.project = ${project} AND r.locale = ${locale} AND r.catalog IN (SELECT catalog FROM drafts WHERE project = ${project} AND locale = ${locale} AND NOT reviewed)`;

/** Brings texts that [catalogId] has had for a while up to what people changed or read in [from] since. */
async function takeCorrections(tx: SQL, project: string, from: string, catalogId: string) {
  const locales = await tx`SELECT DISTINCT locale FROM drafts WHERE project = ${project} AND catalog = ${catalogId} ORDER BY locale` as { locale: string }[];
  for (const { locale } of locales) {
    await lockLanguage(tx, project, locale);
    const changed = await tx`WITH live AS MATERIALIZED (${liveUnapproved(tx, project, locale)})
      UPDATE drafts d SET value = m.value, reviewed = true, origin = m.origin, author = m.author, updated_at = m.updated_at,
        concern = m.concern, concern_detail = m.concern_detail, checked_at = m.checked_at, checked_by = m.checked_by, voice = m.voice
      FROM drafts m WHERE m.project = d.project AND m.catalog = ${from} AND m.locale = d.locale AND m.key = d.key AND m.source_signature = d.source_signature
        AND (m.reviewed OR (m.catalog, m.key, m.value) IN (SELECT catalog, key, value FROM live))
        AND d.project = ${project} AND d.catalog = ${catalogId} AND d.locale = ${locale}
        AND CASE WHEN m.value = d.value THEN m.checked_at IS NOT NULL AND d.checked_at IS NULL
          ELSE COALESCE(m.updated_at, '-infinity') > COALESCE(d.updated_at, '-infinity') END RETURNING d.key`;
    if (changed.length) await publishLocaleBundle(tx, project, await channelOf(tx, project), catalogId, locale, { drafts: false });
  }
}

/** The catalog of the app's main version that was imported last. */
export async function mainCatalogId(db: SQL, project: string): Promise<string | undefined> {
  const [row] = await db`SELECT catalog FROM catalog_commits WHERE project = ${project} AND NOT branch ORDER BY imported_at DESC LIMIT 1`;
  return row?.catalog as string | undefined;
}

/** The catalog people see and edit: the main version, or any while there is none. */
export async function latestCatalogId(db: SQL, project: string): Promise<string | undefined> {
  const main = await mainCatalogId(db, project);
  const [found] = main ? [{ catalog: main }] : await db`SELECT digest AS catalog FROM catalogs WHERE project = ${project} LIMIT 1`;
  return found?.catalog as string | undefined;
}

export async function loadCatalog(db: SQL, project: string, digest: string): Promise<Catalog | undefined> {
  const [row] = await db`SELECT data FROM catalogs WHERE project = ${project} AND digest = ${digest}`;
  return row?.data as Catalog | undefined;
}

export async function loadVoice(db: SQL, project: string, locale: string): Promise<Voice> {
  const [row] = await db`SELECT name, parent_locale, instructions, glossary FROM project_locales WHERE project = ${project} AND locale = ${locale}`;
  return {
    locale, name: (row?.name as string) || locale, parentLocale: (row?.parent_locale as string) || "",
    instructions: (row?.instructions as string) || "", glossary: (row?.glossary as Record<string, string>) ?? {},
  };
}

export const contextOf = (voice: Voice): LocaleContext => ({
  name: voice.name,
  parentLocale: voice.parentLocale || undefined,
  instructions: voice.instructions || undefined,
  glossary: Object.keys(voice.glossary).length ? voice.glossary : undefined,
});

/**
 * Publishes everything stored for a language to the project's delivery channel, or without [drafts] only what is approved.
 * What is live stays live, stored or not: a save must never take other texts out of an app. [back] says what texts are again, or null to take them out.
 */
export async function publishLocaleBundle(
  db: SQL, project: string, channel: string, catalogId: string, locale: string, { back = {}, drafts = true }: { back?: Record<string, string | null>; drafts?: boolean } = {},
): Promise<number> {
  return await together(db, async tx => {
    await lockLanguage(tx, project, locale);
    const [released] = await tx`SELECT b.body FROM releases r JOIN bundles b USING (project, channel, catalog, locale, digest)
      WHERE r.project = ${project} AND r.channel = ${channel} AND r.catalog = ${catalogId} AND r.locale = ${locale}`;
    const rows = await tx`SELECT key, value FROM drafts
      WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale} AND (reviewed OR ${drafts})` as { key: string; value: string }[];
    const messages: Messages = Object.assign(Object.create(null), released && (JSON.parse(released.body) as Bundle).messages);
    for (const { key, value } of rows) messages[key] = value;
    for (const [key, value] of Object.entries(back)) { if (value === null) delete messages[key]; else messages[key] = value; }
    const count = Object.keys(messages).length;
    // Undoing the only translation must also take it out of the app.
    if (!count) await tx`DELETE FROM releases WHERE project = ${project} AND channel = ${channel} AND catalog = ${catalogId} AND locale = ${locale}`;
    else await release(tx, project, channel, { v: 1, catalog: catalogId, locale, messages });
    return count;
  });
}

/** Points a channel to [bundle] and returns its digest. */
export async function release(tx: SQL, project: string, channel: string, bundle: Bundle): Promise<string> {
  const { catalog, locale } = bundle, serialized = canonical(bundle), id = sha(serialized);
  await tx`INSERT INTO bundles (project, channel, catalog, locale, digest, body)
    VALUES (${project}, ${channel}, ${catalog}, ${locale}, ${id}, ${serialized}) ON CONFLICT DO NOTHING`;
  await tx`INSERT INTO releases (project, channel, catalog, locale, digest) VALUES (${project}, ${channel}, ${catalog}, ${locale}, ${id})
    ON CONFLICT (project, channel, catalog, locale) DO UPDATE SET digest = excluded.digest`;
  return id;
}

/** Of [messages], published for [previous], those whose text is the same in [catalog]. */
export function unchangedMessages(previous: Catalog, catalog: Catalog, messages: Messages): Messages {
  return Object.fromEntries(Object.entries(messages).filter(([key, value]) =>
    Object.hasOwn(catalog.entries, key) && Object.hasOwn(previous.entries, key) &&
    entrySignature(catalog, key) === entrySignature(previous, key) && compatible(catalog.entries[key]!, value)));
}

/**
 * The published translations a build with [catalog] starts with. A build often comes before its texts were imported from Git:
 * then each text has what is live for it in the app's last version, or else in another one that has the same text.
 */
export async function snapshotBundles(db: SQL, project: string, channel: string, catalog: Catalog): Promise<Record<string, Bundle>> {
  const catalogId = sha(canonical(catalog));
  const rows = await db`WITH versions AS (${versionsOf(db, project)})
    SELECT latest.locale, latest.catalog, b.body FROM (
      SELECT DISTINCT ON (locale) project, channel, catalog, locale, digest FROM releases r LEFT JOIN versions v USING (catalog)
      WHERE project = ${project} AND channel = ${channel}
        AND NOT EXISTS (SELECT FROM project_locales l WHERE l.project = r.project AND l.locale = r.locale AND l.removed_at IS NOT NULL)
      ORDER BY locale, catalog = ${catalogId} DESC, COALESCE(v.branch, false), v.imported_at DESC NULLS LAST, catalog
    ) latest JOIN bundles b USING (project, channel, catalog, locale, digest) ORDER BY latest.locale` as { locale: string; catalog: string; body: string }[];
  const sources = new Map<string, Catalog>();
  const found = new Map<string, Messages>();
  for (const row of rows) {
    let { messages } = JSON.parse(row.body) as Bundle;
    if (row.catalog !== catalogId) {
      if (!sources.has(row.catalog)) sources.set(row.catalog, (await loadCatalog(db, project, row.catalog))!);
      messages = unchangedMessages(sources.get(row.catalog)!, catalog, messages);
    }
    found.set(row.locale, messages);
  }
  // A published catalog is served as it is.
  const open = rows.filter(row => row.catalog !== catalogId).map(row => row.locale);
  const signatures = new Map(Object.keys(catalog.entries).filter(key => catalog.entries[key]!.kind !== "local" && open.some(locale => !Object.hasOwn(found.get(locale)!, key))).map(key => [entrySignature(catalog, key), key]));
  if (signatures.size) {
    const others = await db`WITH versions AS (${versionsOf(db, project)}), ranked AS (
        SELECT d.locale, d.key, d.value, r.catalog, r.digest,
          row_number() OVER (PARTITION BY d.locale, d.key ORDER BY COALESCE(v.branch, false), d.reviewed DESC, d.updated_at DESC NULLS LAST, v.imported_at DESC NULLS LAST, catalog) AS rank
        FROM drafts d JOIN releases r USING (project, catalog, locale) LEFT JOIN versions v USING (catalog)
        WHERE d.project = ${project} AND r.channel = ${channel} AND d.locale = ANY(${db.array(open, "TEXT")}) AND d.source_signature = ANY(${db.array([...signatures.keys()], "TEXT")})
      )
      SELECT t.locale, jsonb_agg(jsonb_build_array(t.rank, t.key, t.value)) AS texts,
        (SELECT body FROM bundles b WHERE b.project = ${project} AND b.channel = ${channel} AND b.catalog = t.catalog AND b.locale = t.locale AND b.digest = t.digest) AS body
      FROM ranked t WHERE t.rank <= 10 GROUP BY t.locale, t.catalog, t.digest` as { locale: string; texts: unknown; body: string }[];
    // What is stored may not be live yet, as while an agent is at work. Then the next best counts.
    const live = others.flatMap(row => {
      const { messages } = JSON.parse(row.body) as Bundle;
      return json<[number, string, string][]>(row.texts)!.filter(([, key, value]) => messages[key] === value).map(([rank, key, value]) => ({ rank, key, value, locale: row.locale }));
    }).sort((a, b) => a.rank - b.rank);
    for (const { locale, key, value } of live) {
      const messages = found.get(locale)!;
      if (!Object.hasOwn(messages, key) && compatible(catalog.entries[key]!, value)) messages[key] = value;
    }
  }
  return Object.fromEntries([...found].filter(([, messages]) => Object.keys(messages).length).map(([locale, messages]) => [locale, { v: 1, catalog: catalogId, locale, messages }]));
}

export async function channelOf(db: SQL, project: string): Promise<string> {
  const [conn] = await db`SELECT default_channel FROM project_connections WHERE project = ${project}`;
  return (conn?.default_channel as string) || "stable";
}

type Written = { value: string; reviewed: boolean; concern?: Concern | null };

/** Stores translations over whatever was there, and remembers what that was. Does not publish. */
export async function writeTexts(
  db: SQL, at: { project: string; catalogId: string; catalog: Catalog; locale: string }, texts: Record<string, Written>, by: Writer,
) {
  const { project, catalogId, catalog, locale } = at;
  const person = by.origin !== "ai";
  await together(db, async tx => {
    await lockLanguage(tx, project, locale);
    const now = new Date().toISOString();
    for (const keys of inParts(Object.keys(texts))) {
      const before = await tx`SELECT key, to_jsonb(drafts) - 'project' - 'catalog' - 'locale' - 'key' AS row, value, updated_at, checked_at, checked_by FROM drafts
        WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale} AND key IN ${tx(keys)} FOR UPDATE` as { key: string; row: unknown; value: string; updated_at: Date | null; checked_at: Date | null; checked_by: string | null }[];
      const earlier = new Map(before.map(item => [item.key, item]));
      // Whoever has read a text has read it, also when AI writes the very same words again.
      const read = (key: string) => (earlier.get(key)?.value === texts[key]!.value ? earlier.get(key) : undefined);
      const rows = keys.map(key => ({
        project, catalog: catalogId, locale, key, source_signature: entrySignature(catalog, key),
        value: texts[key]!.value, reviewed: texts[key]!.reviewed, origin: by.origin, author: by.author,
        // Saying the same again is no newer than a correction another version got since.
        updated_at: read(key)?.updated_at ?? now,
        concern: texts[key]!.concern?.code ?? null,
        concern_detail: texts[key]!.concern?.detail ?? null,
        checked_at: person ? now : read(key)?.checked_at ?? null, checked_by: person ? by.author : read(key)?.checked_by ?? null,
        voice: person ? null : by.voice ?? null,
      }));
      await tx`INSERT INTO drafts ${tx(rows)} ON CONFLICT (project, catalog, locale, key) DO UPDATE SET
        value = excluded.value, reviewed = excluded.reviewed, origin = excluded.origin, author = excluded.author, updated_at = excluded.updated_at,
        concern = excluded.concern, concern_detail = excluded.concern_detail, checked_at = excluded.checked_at, checked_by = excluded.checked_by, voice = excluded.voice`;
      const changes = keys.filter(key => earlier.get(key)?.value !== texts[key]!.value).map(key => ({
        project, catalog: catalogId, locale, key, value: texts[key]!.value,
        before: earlier.get(key)?.row ?? null,
        origin: by.origin, author: by.author, job_id: by.jobId ?? null, changed_at: now,
      }));
      if (changes.length) await tx`INSERT INTO text_changes ${tx(changes)}`;
      await tx`DELETE FROM rejected_texts WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale} AND key IN ${tx(keys)}`;
    }
  });
}

const json = <T>(value: unknown): T | null => (typeof value === "string" ? JSON.parse(value) as T : (value as T) ?? null);

/** Every text of the latest catalog in one language. */
export async function listTexts(db: SQL, project: string, locale: string): Promise<{ catalog: string; sourceLocale: string; voice: Voice; texts: Text[] } | undefined> {
  const catalogId = await latestCatalogId(db, project);
  const catalog = catalogId && await loadCatalog(db, project, catalogId);
  if (!catalogId || !catalog) return undefined;
  const voice = await loadVoice(db, project, locale);
  const [drafts, parents, rejected, released] = await Promise.all([
    db`SELECT key, value, origin, author, updated_at, concern, concern_detail, checked_at, checked_by FROM drafts
      WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}` as Promise<Record<string, any>[]>,
    voice.parentLocale ? db`SELECT key, value FROM drafts
      WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${voice.parentLocale}` as Promise<{ key: string; value: string }[]> : [],
    db`SELECT key, value FROM rejected_texts
      WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}` as Promise<{ key: string; value: string }[]>,
    channelOf(db, project).then(channel => db`SELECT b.body FROM releases r JOIN bundles b USING (project, channel, catalog, locale, digest)
      WHERE r.project = ${project} AND r.channel = ${channel} AND r.catalog = ${catalogId} AND r.locale = ${locale}` as Promise<{ body: string }[]>),
  ]);
  const live = released[0] ? (JSON.parse(released[0].body) as Bundle).messages : {};
  const byKey = new Map(drafts.map(row => [row.key as string, row]));
  const parentOf = new Map(parents.map(row => [row.key, row.value]));
  const rejectedOf = new Map(rejected.map(row => [row.key, row.value]));
  const texts = Object.entries(catalog.entries).flatMap(([key, entry]): Text[] => {
    if (entry.kind === "local") return [];
    const row = byKey.get(key);
    return [{
      key, kind: entry.kind, source: entry.source, context: entry.context, ...(entry.kind === "icu" ? { args: [...entry.args] } : {}),
      value: row?.value ?? null, live: row ? live[key] === row.value : false, origin: row?.origin ?? null, author: row?.author ?? null, updatedAt: row?.updated_at ?? null,
      concern: row?.concern ? { code: row.concern, detail: json<Record<string, string>>(row.concern_detail) ?? {} } : null,
      checkedAt: row?.checked_at ?? null, checkedBy: row?.checked_by ?? null,
      rejected: row ? null : rejectedOf.get(key) ?? null, parentValue: parentOf.get(key) ?? null,
    }];
  });
  texts.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { catalog: catalogId, sourceLocale: catalog.sourceLocale, voice, texts };
}

export type Found = { project: string; locale: string; language: string; key: string; kind: Text["kind"]; source: string; value: string | null; score: number };

/** Finds texts by what somebody saw, in every project and language. */
export async function searchTexts(db: SQL, query: string, limit = 12): Promise<Found[]> {
  const words = [...new Set(query.match(/[\p{L}\p{N}]{3,}/gu) ?? (query.trim() ? [query.trim()] : []))].sort((a, b) => b.length - a.length).slice(0, 8);
  if (!words.length) return [];
  const like = words.map(loosely);
  // The value itself may be all that is left of a word, so rank in JavaScript and only narrow down here.
  const translated = await db`WITH latest AS (
      SELECT DISTINCT ON (c.project) c.project, c.catalog FROM catalog_commits c JOIN project_connections p USING (project) WHERE NOT c.branch
      ORDER BY c.project, c.imported_at DESC
    )
    SELECT d.project, d.locale, d.key, d.value, d.catalog, COALESCE(l.name, d.locale) AS language
    FROM drafts d JOIN latest USING (project, catalog) LEFT JOIN project_locales l ON l.project = d.project AND l.locale = d.locale
    WHERE l.removed_at IS NULL AND d.value ~* ANY(${db.array(like, "TEXT")}) LIMIT 3000` as { project: string; locale: string; key: string; value: string; catalog: string; language: string }[];
  const sources = await db`WITH latest AS (
      SELECT DISTINCT ON (c.project) c.project, c.catalog FROM catalog_commits c JOIN project_connections p USING (project) WHERE NOT c.branch
      ORDER BY c.project, c.imported_at DESC
    )
    SELECT c.project, c.digest AS catalog, e.key, e.value->>'source' AS source FROM catalogs c
    JOIN latest ON latest.project = c.project AND latest.catalog = c.digest, jsonb_each(c.data->'entries') e
    WHERE e.value->>'kind' <> 'local' AND (e.value->>'source' ~* ANY(${db.array(like, "TEXT")}) OR e.key ~* ANY(${db.array(like, "TEXT")})) LIMIT 1000` as { project: string; catalog: string; key: string; source: string }[];

  const guess = (value: string): Text["kind"] => (/\{\w+, (plural|select|selectordinal),/.test(value) ? "icu" : placeholders(value).length ? "template" : "text");
  const scored = translated.map(row => ({ ...row, score: matchSeen(guess(row.value), row.value, query, row.locale) }))
    .filter(row => row.score >= 0.34).sort((a, b) => b.score - a.score || a.value.length - b.value.length).slice(0, limit);
  const english = sources.map(row => ({ ...row, score: Math.max(matchSeen(guess(row.source), row.source, query), row.key.toLowerCase() === query.trim().toLowerCase() ? 1 : 0) * 0.95 }))
    .filter(row => row.score >= 0.45).sort((a, b) => b.score - a.score || a.source.length - b.source.length).slice(0, limit);

  const found = new Map<string, Found>();
  const add = (item: Found) => {
    const id = `${item.project} ${item.locale} ${item.key}`;
    if ((found.get(id)?.score ?? -1) < item.score) found.set(id, item);
  };
  const sourceOf = new Map(sources.map(row => [`${row.project} ${row.key}`, row.source]));
  const unknown = scored.filter(row => !sourceOf.has(`${row.project} ${row.key}`));
  for (const project of new Set(unknown.map(row => row.project))) {
    const rows = unknown.filter(row => row.project === project);
    const entries = await db`SELECT key, data->'entries'->key->>'source' AS source FROM catalogs, unnest(${db.array(rows.map(row => row.key), "TEXT")}) AS key
      WHERE project = ${project} AND digest = ${rows[0]!.catalog}` as { key: string; source: string }[];
    for (const { key, source } of entries) sourceOf.set(`${project} ${key}`, source);
  }
  for (const { project, locale, key, value, language, score } of scored) {
    const source = sourceOf.get(`${project} ${key}`) ?? "";
    add({ project, locale, language, key, kind: guess(source || value), source, value, score });
  }
  if (english.length) {
    const projects = [...new Set(english.map(row => row.project))];
    const languages = await db`SELECT project, locale, name FROM project_locales WHERE removed_at IS NULL AND project IN ${db(projects)} ORDER BY locale` as { project: string; locale: string; name: string }[];
    const values = await db`SELECT project, catalog, locale, key, value FROM drafts
      WHERE project IN ${db(projects)} AND catalog IN ${db([...new Set(english.map(row => row.catalog))])} AND key IN ${db([...new Set(english.map(row => row.key))])}` as { project: string; locale: string; key: string; value: string }[];
    const valueOf = new Map(values.map(row => [`${row.project} ${row.locale} ${row.key}`, row.value]));
    for (const { project, key, source, score } of english) {
      for (const { locale, name } of languages.filter(item => item.project === project)) {
        add({ project, locale, language: name, key, kind: guess(source), source, value: valueOf.get(`${project} ${locale} ${key}`) ?? null, score });
      }
    }
  }
  const all = [...found.values()].sort((a, b) => b.score - a.score || (a.value ?? a.source).length - (b.value ?? b.source).length);
  // When one is what they saw, similar ones are noise.
  const exact = all.filter(item => item.score >= 0.95);
  return (exact.length ? all.filter(item => item.score >= 0.75) : all).slice(0, limit);
}

/** Marks AI texts as looked at, or takes that back. */
export async function checkTexts(db: SQL, project: string, locale: string, keys: string[], checked: boolean, author: string | null): Promise<number> {
  const catalogId = await latestCatalogId(db, project);
  if (!catalogId || !keys.length) return 0;
  const rows = checked
    ? await db`UPDATE drafts SET checked_at = now(), checked_by = ${author}
        WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale} AND key IN ${db(keys)} AND checked_at IS NULL RETURNING key`
    : await db`UPDATE drafts SET checked_at = NULL, checked_by = NULL
        WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale} AND key IN ${db(keys)} AND (origin = 'ai' OR concern IS NOT NULL) RETURNING key`;
  return rows.length;
}

export type Change = { id: string; value: string; before: string | null; origin: Origin; author: string | null; at: string; undone: boolean };

export async function textHistory(db: SQL, project: string, locale: string, key: string): Promise<Change[]> {
  const rows = await db`SELECT id::text, value, before->>'value' AS before, origin, author, changed_at, undone_at FROM text_changes
    WHERE project = ${project} AND locale = ${locale} AND key = ${key} ORDER BY text_changes.id DESC LIMIT 20` as Record<string, any>[];
  return rows.map(row => ({ id: row.id, value: row.value, before: row.before, origin: row.origin, author: row.author, at: row.changed_at, undone: Boolean(row.undone_at) }));
}

/**
 * Takes back the last change of a text, or every change an agent or a push made, and publishes. Versions of the app that have carried
 * the change over lose it, too; otherwise the next one would bring it back. Returns the keys that changed.
 */
export async function undo(db: SQL, project: string, what: { locale: string; key: string } | { jobId: string }): Promise<{ locale: string; keys: string[] } | undefined> {
  return await together(db, async tx => {
    const latest = await latestCatalogId(tx, project) ?? "", columns = tx`id, catalog, locale, key, value, before, changed_at, job_id`;
    const changes = ("key" in what
      ? await tx`WITH last AS (SELECT ${columns} FROM text_changes
          WHERE project = ${project} AND locale = ${what.locale} AND key = ${what.key} AND undone_at IS NULL
            -- Made in the latest version, or carried over to it.
            AND (catalog = ${latest} OR (value, changed_at) IN (SELECT value, updated_at FROM drafts WHERE project = ${project} AND catalog = ${latest} AND locale = ${what.locale} AND key = ${what.key}))
          ORDER BY id DESC LIMIT 1)
        -- A push may have changed the text in a branch and in the main version.
        SELECT * FROM last UNION SELECT ${columns} FROM text_changes WHERE project = ${project} AND locale = ${what.locale} AND key = ${what.key} AND undone_at IS NULL AND job_id = (SELECT job_id FROM last) ORDER BY id`
      : await tx`SELECT ${columns} FROM text_changes WHERE project = ${project} AND job_id = ${what.jobId} AND undone_at IS NULL ORDER BY id`) as Record<string, any>[];
    if (!changes.length) return undefined;
    const locale = changes[0]!.locale as string, touched = new Map<string, Record<string, string | null>>();
    await lockLanguage(tx, project, locale);
    for (const [key, all] of Map.groupBy(changes, change => change.key as string)) {
      const found: { change: Record<string, any>; rows: { catalog: string; checked_at: Date | null }[] }[] = [];
      for (const change of all) {
        const elsewhere = all.filter(other => other !== change).map(other => other.catalog as string);
        // A text keeps the time of its last change when another version takes it over.
        found.push({ change, rows: await tx`SELECT catalog, checked_at FROM drafts WHERE project = ${project} AND locale = ${locale} AND key = ${key} AND value = ${change.value}
          AND catalog IN (SELECT ${change.catalog} UNION SELECT catalog FROM drafts WHERE project = ${project} AND locale = ${locale} AND key = ${key} AND reviewed AND updated_at = ${change.changed_at})
          AND catalog <> ALL(${tx.array(elsewhere, "TEXT")}) FOR UPDATE` });
      }
      // Somebody has found right what an agent wrote, in whichever version they read it; their decision stays.
      if ("jobId" in what && found.some(({ rows }) => rows.some(row => row.checked_at))) continue;
      for (const { change, rows } of found) {
        if (!rows.length) continue;
        const before = json<Record<string, any>>(change.before), at = tx`project = ${project} AND locale = ${locale} AND key = ${key} AND catalog IN ${tx(rows.map(row => row.catalog))}`;
        if (!before) await tx`DELETE FROM drafts WHERE ${at}`;
        else {
          await tx`UPDATE drafts SET value = ${before.value}, reviewed = ${before.reviewed}, origin = ${before.origin}, author = ${before.author},
            updated_at = ${before.updated_at}, concern = ${before.concern}, concern_detail = ${before.concern_detail ? JSON.stringify(json(before.concern_detail)) : null}::text::jsonb,
            checked_at = ${before.checked_at}, checked_by = ${before.checked_by}, voice = ${before.voice ?? null} WHERE ${at}`;
        }
        await tx`UPDATE text_changes SET undone_at = now() WHERE id = ${change.id}`;
        for (const { catalog } of rows) touched.set(catalog, Object.assign(touched.get(catalog) ?? Object.create(null), { [key]: before?.value ?? null }));
      }
    }
    const channel = await channelOf(tx, project);
    for (const [catalog, back] of touched) await publishLocaleBundle(tx, project, channel, catalog, locale, { back, drafts: false });
    return { locale, keys: [...new Set([...touched.values()].flatMap(back => Object.keys(back)))] };
  });
}

/** Checks what AI answered for [keys] and says why the unusable ones are unusable. */
export function sortAnswers(catalog: Catalog, keys: string[], output: Record<string, unknown>, voice: Voice) {
  const good: Record<string, { value: string; reviewed: boolean; concern: Concern | null }> = {};
  const rejected: Record<string, string> = {};
  for (const key of keys) {
    const answer = output[key];
    const entry = catalog.entries[key]!;
    if (isValidText(answer) && compatible(entry, answer)) good[key] = { value: answer, reviewed: true, concern: concernAbout(key, entry, answer, voice, catalog.sourceLocale) };
    else if (isValidText(answer) && answer) rejected[key] = answer;
  }
  return { good, rejected };
}

/** Marks texts that replace a sentence a person other than [except] wrote, because the English changed. */
export async function markReplaced(db: SQL, project: string, locale: string, texts: Record<string, { concern: Concern | null }>, except = "") {
  const keys = Object.keys(texts);
  if (!keys.length) return;
  const rows = await db`WITH versions AS (${versionsOf(db, project)})
    SELECT DISTINCT ON (key) key, value, catalog, author FROM drafts LEFT JOIN versions v USING (catalog)
    WHERE project = ${project} AND locale = ${locale} AND key IN ${db(keys)} AND origin IN ('human', 'cli')
    ORDER BY key, COALESCE(v.branch, false), updated_at DESC` as { key: string; value: string; catalog: string; author: string | null }[];
  for (const catalogId of new Set(rows.map(row => row.catalog))) {
    const old = await loadCatalog(db, project, catalogId);
    for (const { key, value } of rows.filter(row => row.catalog === catalogId && !(except && row.author === except))) {
      const entry = old?.entries[key];
      texts[key]!.concern = { code: "replaced", detail: { before: value, source: entry && entry.kind !== "local" ? entry.source : "" } };
    }
  }
}

/**
 * Looks at the texts again after the voice changed: what kept to the old words may break the new ones, and the other way round.
 * A person's text is only asked about when it fitted [before] and no longer does.
 */
export async function recheckTexts(db: SQL, project: string, locale: string, before?: Pick<Voice, "instructions" | "glossary">) {
  const catalogId = await latestCatalogId(db, project);
  const catalog = catalogId && await loadCatalog(db, project, catalogId);
  if (!catalog) return;
  const voice = await loadVoice(db, project, locale);
  const rows = await db`SELECT key, value, origin = 'ai' AS ai, checked_at IS NULL AS open, concern, concern_detail FROM drafts WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}
    AND (origin <> 'ai' OR checked_at IS NULL) AND concern IS DISTINCT FROM 'replaced'` as { key: string; value: string; ai: boolean; open: boolean; concern: string | null; concern_detail: unknown }[];
  const changed = rows.flatMap(row => {
    const entry = catalog.entries[row.key];
    const found = entry ? concernAbout(row.key, entry, row.value, voice, catalog.sourceLocale) : null;
    const asked = row.ai || (row.open && row.concern !== null);
    const now = asked || (found && before && !concernAbout(row.key, entry!, row.value, { ...voice, ...before }, catalog.sourceLocale)) ? found : null;
    if (!asked && !now) return [];
    const same = (now?.code ?? null) === row.concern && Bun.deepEquals(now?.detail ?? null, json(row.concern_detail));
    return same ? [] : [{ key: row.key, concern: now?.code ?? null, detail: now?.detail ?? null }];
  });
  if (!changed.length) return;
  await db`UPDATE drafts d SET concern = n.concern, concern_detail = n.detail, checked_at = NULL, checked_by = NULL FROM jsonb_to_recordset(${JSON.stringify(changed)}::text::jsonb) AS n(key text, concern text, detail jsonb)
    WHERE d.project = ${project} AND d.catalog = ${catalogId} AND d.locale = ${locale} AND d.key = n.key AND (d.origin <> 'ai' OR d.checked_at IS NULL)`;
}

/** Other ways to say one text. Nothing is saved. */
export async function suggest(translate: Translator, catalog: Catalog, key: string, voice: Voice, wish: string | undefined, neighbours: LocaleContext["neighbours"]): Promise<string[]> {
  const entry = catalog.entries[key]!;
  const output = await translate(catalog.sourceLocale, voice.locale, [translationInput(key, entry)], { ...contextOf(voice), variants: 4, wish, neighbours });
  const answers = Array.isArray(output[key]) ? output[key] as unknown[] : [];
  return [...new Set(answers.filter((answer): answer is string => isValidText(answer) && compatible(entry, answer)))].slice(0, 4);
}

export type Sample = SceneText & { kept: boolean; now: string | null; then: string | null; /** Whether the language has this text already. */ written: boolean; /** What would still look odd in [then]. */ concern: Concern | null };

const PREVIEW = { asked: 12, changed: 6, shown: 5 };
/** [same] counts the texts that would stay as they are, of which some are among the samples. */
export type Preview = {
  own: boolean;
  same: number;
  samples: Sample[];
  screens: (Scene<Sample> & { focus: string })[];
  sourceLocale: string;
};

/** Real texts as they are and as a changed voice would say them, those that change first. Nothing is saved. */
export async function previewVoice(db: SQL, translate: Translator, project: string, voice: Voice, skip: number, focus?: string): Promise<Preview | undefined> {
  const catalogId = await latestCatalogId(db, project);
  const catalog = catalogId && await loadCatalog(db, project, catalogId);
  if (!catalog) return undefined;
  const read = async (locale: string) => new Map((locale ? await db`SELECT key, value, origin FROM drafts
    WHERE project = ${project} AND catalog = ${catalogId} AND locale = ${locale}` as { key: string; value: string; origin: string | null }[] : []).map(row => [row.key, row]));
  const [own, parent] = await Promise.all([read(voice.locale), read(voice.parentLocale)]);
  const texts = Object.entries(catalog.entries).flatMap(([key, entry]): SceneText[] =>
    entry.kind === "local" ? [] : [{ key, kind: entry.kind, source: entry.source }]);
  const all = texts.map(text => text.key).sort();
  if (focus && !all.includes(focus)) throw new RangeError("Unknown preview text");
  // What saving would write: AI's own texts again or, where it has none, the missing ones. It never writes over people.
  const byAi = all.filter(key => own.get(key)?.origin === "ai"), missing = all.filter(key => !own.has(key));
  const wouldWrite = byAi.length ? byAi : missing.length ? missing : all;
  const sourceOf = (key: string) => { const entry = catalog.entries[key]!; return entry.kind === "local" ? "" : entry.source; };
  const [saved] = await db`SELECT 1 FROM project_locales WHERE project = ${project} AND locale = ${voice.locale}`;
  const old = saved && await loadVoice(db, project, voice.locale);
  const fresh = Object.entries(voice.glossary).filter(([term, target]) => old && old.glossary[term] !== target).map(([term]) => term);
  const screens = trialAfter(texts, wouldWrite, left => sampleKeys(sourceOf, left, voice.glossary, 0, PREVIEW.asked, fresh), { limit: PREVIEW.asked, skip, lead: fresh.length > 0, focus });
  const keys = screens.flatMap(screen => screen.items.map(item => item.text.key));
  // Neighbours a real run would not touch stay as they are. Where it has nothing to write at all, the trial shows how the voice would say what is there.
  const kept = (key: string) => (byAi.length > 0 || missing.length > 0) && own.has(key) && own.get(key)!.origin !== "ai";
  const write = async (as: Voice, which: string[]): Promise<Record<string, { value: string; concern: Concern | null }>> => (which.length
    ? sortAnswers(catalog, which, await translate(catalog.sourceLocale, as.locale, which.map(key => translationInput(key, catalog.entries[key]!)), contextOf(as)), as).good : {});
  // Where a text is missing, only the saved voice's own attempt shows what the change does.
  const [good, earlier] = await Promise.all([write(voice, keys.filter(key => !kept(key))), old ? write(old, keys.filter(key => !own.has(key))) : ({} as Record<string, { value: string; concern: Concern | null }>)]);
  const samples = keys.map((key): Sample => {
    const entry = catalog.entries[key]!;
    return { key, kind: entry.kind as Text["kind"], source: entry.kind === "local" ? "" : entry.source, now: own.get(key)?.value ?? earlier[key]?.value ?? (saved ? null : parent.get(key)?.value) ?? null, then: kept(key) ? own.get(key)!.value : good[key]?.value ?? null, written: own.has(key), kept: kept(key) && own.get(key)!.origin !== null, concern: good[key]?.concern ?? null };
  });
  const changes = (sample: Sample) => sample.then !== null && sample.then !== sample.now;
  return {
    // Whether "now" is this language or the one it is based on.
    own: Boolean(saved) || own.size > 0,
    sourceLocale: catalog.sourceLocale,
    screens: screens.map(({ kind, focus, items }) => ({
      kind, focus, items: items.map(({ text, role }) => ({ role, text: samples.find(sample => sample.key === text.key)! })),
    })),
    same: samples.filter(sample => sample.then !== null && !changes(sample)).length,
    // Those that change come first; a few that do not show how far the change goes.
    samples: [...samples.filter(changes).slice(0, PREVIEW.changed), ...samples.filter(sample => !changes(sample)).slice(0, Math.max(2, PREVIEW.shown - samples.filter(changes).length))],
  };
}
