/**
 * A workspace at its real size: twenty apps, some of them in forty languages. The added apps are copies of the summit
 * book under other names, so what they say does not matter; how long the lists get does.
 */
import { SQL } from "bun";
import { latestCatalogId, publishLocaleBundle } from "../../server/texts";

const names = ["almanach", "backstube", "bergfunk", "dorfladen", "eisstock", "fahrplan", "heuriger", "imkerei", "jausenbox", "liftkarte", "marktplatz", "nachtzug", "postkutsche", "rodelbahn", "skischule", "wanderkarte"];
const tags = ["ar", "bg", "bs", "ca", "cs", "da", "de", "de-CH", "el", "en-GB", "es", "et", "eu", "fa", "fi", "fr", "gl", "he", "hr", "hu", "id", "is", "it", "ja", "ko", "lt", "lv", "nb", "nl", "pl", "pt", "ro", "sk", "sl", "sq", "sr", "sv", "tr"];
const english = new Intl.DisplayNames(["en"], { type: "language" });

export async function seedMany(databaseUrl: string) {
  const db = new SQL({ url: databaseUrl, max: 2 });
  try {
    /** Copies the summit book's German; [gap] texts are left out, as after a release nobody has translated yet. */
    const speak = async (project: string, locale: string, gap: number) => {
      await db`INSERT INTO project_locales (project, locale, name, instructions) VALUES (${project}, ${locale}, ${english.of(locale)!}, 'Short and friendly.') ON CONFLICT DO NOTHING`;
      await db`INSERT INTO drafts (project, catalog, locale, key, source_signature, value, reviewed, origin, author, updated_at, checked_at, checked_by)
        SELECT ${project}, catalog, ${locale}, key, source_signature, value, reviewed, origin, author, updated_at, checked_at, checked_by FROM drafts
        WHERE project = 'gipfelbuch' AND locale = 'de-AT' ORDER BY key OFFSET ${gap} ON CONFLICT DO NOTHING`;
    };
    for (const [i, project] of names.entries()) {
      await db`INSERT INTO catalogs SELECT ${project}, digest, data FROM catalogs WHERE project = 'gipfelbuch'`;
      await db`INSERT INTO catalog_commits (project, catalog, git_commit, imported_at) SELECT ${project}, catalog, git_commit, imported_at - make_interval(days => ${i}) FROM catalog_commits WHERE project = 'gipfelbuch'`;
      await db`INSERT INTO project_connections SELECT (jsonb_populate_record(c, jsonb_build_object('project', ${project}::text, 'repo', ${project}::text))).* FROM project_connections c WHERE project = 'gipfelbuch'`;
      const spoken = ["de-AT", ...tags.slice(0, i % 3 === 0 ? tags.length : 2 + i)];
      for (const [n, locale] of spoken.entries()) await speak(project, locale, i % 5 === 1 && n % 7 === 3 ? 4 + n : 0);
    }
    // The summit book itself speaks forty languages, and its last release is not translated everywhere.
    for (const [n, locale] of tags.entries()) await speak("gipfelbuch", locale, n % 9 === 4 ? 6 + n : 0);
    await db`UPDATE drafts SET origin = 'ai', checked_at = NULL, checked_by = NULL, concern = 'long', concern_detail = '{}'::jsonb
      WHERE (project, locale) IN (('gipfelbuch', 'fr'), ('heuriger', 'it')) AND key IN (SELECT key FROM drafts WHERE project = 'gipfelbuch' AND locale = 'de-AT' ORDER BY key DESC LIMIT 3)`;
    for (const { project, locale } of await db`SELECT DISTINCT project, locale FROM drafts WHERE project IN ${db([...names, "gipfelbuch"])}`) {
      await publishLocaleBundle(db, project, "stable", (await latestCatalogId(db, project))!, locale);
    }
    await db`UPDATE project_connections SET problem = 'git_login', last_maintenance_status = 'error' WHERE project = 'liftkarte'`;
  } finally { await db.close(); }
}
