/**
 * Fills a migrated database with the sample workspace, through the same API the UI uses, so the data is
 * what that version of Schmäh really produces. Times are moved into the past afterwards.
 *
 * - hofladen: German complete, mostly by AI, with yesterday's release not looked at yet; Viennese misses 300 texts
 * - gipfelbuch: finished, written by people
 * - werkstatt: the AI service was down while an agent translated it
 * - stammtisch: connected, nothing fetched yet
 */
import { SQL } from "bun";
import { join } from "node:path";
import { createCatalog } from "../../src/i18n/catalog";
import type { Control } from "./fakes";
import { farmShop, firstRelease, imitate, isNewInRevision2 } from "./fakes";
import { gipfelbuch, werkstatt } from "./sample/texts";
import { addSession, type App } from "./stack";

export const viennese = "Viennese with a wink. Say \"du\", keep it short, never at the cost of being understood.";
export const austrian = "Austrian German as people speak it at the market. Say \"du\", never \"Sie\". Short sentences.";

export async function seed(app: App, fakes: { url: string; control: Control }) {
  const db = new SQL({ url: app.databaseUrl, max: 2 });
  const as = "resi";
  const before = { ...fakes.control };
  try {
    await addSession(db, "resi", fakes.url);
    await addSession(db, "leo", fakes.url);
    Object.assign(fakes.control, { aiDelay: 0, aiStatus: 0, aiSlips: true, revision: 1 });

    const connect = (project: string, owner: string) => app.api(`/api/connections/${project}`, "PUT", {
      provider: "gitea", host: fakes.url, owner, repo: project, branch: "main", defaultChannel: "stable", defaultLocale: "de-AT",
    }, as);
    const sync = async (project: string): Promise<string> => (await app.api(`/api/connections/${project}/sync`, "POST", {}, as)).catalog;
    const save = async (project: string, catalog: string, locale: string, messages: Record<string, string>) => {
      const entries = Object.entries(messages);
      for (let i = 0; i < entries.length; i += 200) {
        await app.api(`/api/projects/${project}/catalogs/${catalog}/drafts/${locale}`, "PUT", { messages: Object.fromEntries(entries.slice(i, i + 200)), reviewed: true }, as);
      }
    };
    const addLanguage = (project: string, locale: string, name: string, parent: string, instructions: string, glossary: Record<string, string> = {}) =>
      db`INSERT INTO project_locales (project, locale, name, parent_locale, instructions, glossary)
        VALUES (${project}, ${locale}, ${name}, ${parent}, ${instructions}, ${JSON.stringify(glossary)}::text::jsonb)`;
    const agentDone = async (project: string, jobs: number) => {
      for (let i = 0; i < 400; i++) {
        const list = (await app.api(`/api/projects/${project}/jobs`)).jobs as { status: string }[];
        if (list.length >= jobs && list.every(job => job.status !== "running")) return;
        await Bun.sleep(25);
      }
      throw new Error(`The agent for ${project} did not finish`);
    };

    // The farm shop's first release: a person wrote the shop front, AI the rest.
    await connect("hofladen", "hofladen");
    let catalog = await sync("hofladen");
    const byHand = farmShop(1).filter(text => /^(home|orders|checkout\.(title|pickup))/.test(text.key) || firstRelease[text.key]);
    await save("hofladen", catalog, "de-AT", Object.fromEntries(byHand.map(text => [text.key, text.de])));
    await addLanguage("hofladen", "de-AT", "Austrian German", "", austrian, { basket: "Korb", box: "Kiste" });
    await app.api("/api/projects/hofladen/locales/de-AT/translate", "POST", undefined, as);
    await agentDone("hofladen", 1);

    // Yesterday's release.
    fakes.control.revision = 2;
    catalog = await sync("hofladen");
    await app.api("/api/projects/hofladen/locales/de-AT/translate", "POST", undefined, as);
    await agentDone("hofladen", 2);
    await addLanguage("hofladen", "de-AT-x-wien", "Viennese", "de-AT", viennese, { box: "Kistl" });
    const texts = farmShop(2);
    const done = texts.filter(text => !/^(catalogue|recipes|pickup)/.test(text.key)).slice(0, texts.length - 300);
    await save("hofladen", catalog, "de-AT-x-wien", Object.fromEntries(done.map(text => [text.key, imitate(text.en, "de-AT-x-wien", viennese, {}, false)])));

    await connect("gipfelbuch", "resi");
    catalog = await sync("gipfelbuch");
    await addLanguage("gipfelbuch", "de-AT", "Austrian German", "", "Short, like a line in a summit book. Say \"du\".");
    await addLanguage("gipfelbuch", "de-AT-x-tirol", "Tyrolean", "de-AT", "Tyrolean, but a guest from Vienna still understands it.");
    await save("gipfelbuch", catalog, "de-AT", Object.fromEntries(gipfelbuch.map(text => [text.key, text.de])));
    await save("gipfelbuch", catalog, "de-AT-x-tirol", Object.fromEntries(gipfelbuch.map(text => [text.key, imitate(text.en, "de-AT-x-tirol", "subtle", {}, false)])));

    await connect("werkstatt", "resi");
    catalog = await sync("werkstatt");
    await save("werkstatt", catalog, "de-AT", Object.fromEntries(werkstatt.filter(text => /^tips/.test(text.key)).map(text => [text.key, text.de])));
    await addLanguage("werkstatt", "de-AT", "Austrian German", "", "Friendly and dry. Say \"du\".", { bike: "Rad" });
    fakes.control.aiStatus = 503;
    await app.api("/api/projects/werkstatt/locales/de-AT/translate", "POST", undefined, as);
    await agentDone("werkstatt", 1);
    fakes.control.aiStatus = 0;

    await connect("stammtisch", "resi");

    // Icons come in while nobody waits for them; here they have to be there. A version from before them has no such address.
    for (const project of ["hofladen", "gipfelbuch", "werkstatt"]) await app.api(`/api/projects/${project}/icons`, "PUT", { path: "" }, as).catch(() => {});

    // Now move it all into the past.
    await db`UPDATE catalog_commits SET imported_at = now() - interval '21 days' WHERE project = 'hofladen' AND git_commit LIKE '1%'`;
    await db`UPDATE catalog_commits SET imported_at = now() - interval '22 hours' WHERE project = 'hofladen' AND git_commit LIKE '2%'`;
    await db`UPDATE catalog_commits SET imported_at = now() - interval '9 days' WHERE project = 'gipfelbuch'`;
    await db`UPDATE catalog_commits SET imported_at = now() - interval '3 hours' WHERE project = 'werkstatt'`;
    const [first, second] = await db`SELECT id FROM translation_jobs WHERE project = 'hofladen' ORDER BY started_at`;
    const shift = (id: string, by: string) => db`UPDATE translation_jobs SET started_at = started_at - ${by}::interval,
      logs = (SELECT COALESCE(jsonb_agg(line || jsonb_build_object('ts', to_char(((line->>'ts')::timestamptz - ${by}::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))), '[]') FROM jsonb_array_elements(logs) line),
      updated_at = updated_at - ${by}::interval, finished_at = finished_at - ${by}::interval WHERE id = ${id}`;
    await shift(first.id, "21 days");
    await shift(second.id, "21 hours");
    const [failed] = await db`SELECT id FROM translation_jobs WHERE project = 'werkstatt'`;
    await shift(failed.id, "3 hours");
    await db`UPDATE project_connections SET last_maintenance_at = now() - interval '21 hours', auto_sync_enabled = true WHERE project = 'hofladen'`;
    await db`UPDATE project_connections SET last_maintenance_at = now() - interval '9 hours', auto_sync_enabled = true, auto_translate_enabled = true WHERE project = 'gipfelbuch'`;
    await db`UPDATE project_connections SET last_maintenance_at = now() - interval '3 hours' WHERE project = 'werkstatt'`;

    // Versions that record who wrote a text and when.
    const [tracks] = await db`SELECT 1 FROM information_schema.columns WHERE table_name = 'drafts' AND column_name = 'origin'`;
    if (tracks) await (await import("./seed-origins")).backdate(db, isNewInRevision2);
  } finally {
    Object.assign(fakes.control, before);
    await db.close();
  }
}

/** Schmäh's own interface in German. Schmäh gets it from itself, like any other app; it stays out of the list of apps. */
export async function seedInterface(app: App, root: string) {
  const read = (file: string) => Bun.file(join(root, file)).json() as Promise<Record<string, string>>;
  const [english, german] = await Promise.all([read("src/i18n/en.json"), read("scripts/schmaeh-de-AT.json")]);
  const { catalog } = await app.api("/api/projects/schmaeh/catalogs", "POST", { gitCommit: "5".repeat(40), catalog: createCatalog(english) }, "resi");
  await app.api("/api/projects/schmaeh/locales/de-AT/describe", "PUT", { name: "Deutsch" }, "resi");
  const entries = Object.entries(german);
  for (let i = 0; i < entries.length; i += 400) {
    await app.api(`/api/projects/schmaeh/catalogs/${catalog}/drafts/de-AT`, "PUT", { messages: Object.fromEntries(entries.slice(i, i + 400)), reviewed: true }, "resi");
  }
}
