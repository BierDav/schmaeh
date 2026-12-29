/**
 * `schmaeh-bundle`: writes the published translations of an app into its source tree, so that its build ships them.
 * Every language becomes a module of its own that is imported on demand: a web app loads only the language it shows,
 * and an app that ships its web build has all of them.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { canonical, localeTag, record, safePart, type Messages } from "../packages/client/src/protocol";

const usage = `Usage: schmaeh-bundle --url <server> --project <project> --catalog <file> --out <directory> [--channel stable]
       schmaeh-bundle --empty --out <directory>

  --catalog  The build's v1 catalog as JSON, or what schmaeh-extract-heller prints for an import; - reads stdin
  --empty    Bundle no translations and use no network, for local development`;
const header = "// Written by schmaeh-bundle. Do not edit.\n";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The bundles for [catalog], checked, with their digests. */
async function download(url: string, project: string, channel: string, catalog: unknown) {
  const base = url.replace(/\/+$/, "");
  const response = await fetch(`${base}/v1/projects/${encodeURIComponent(project)}/channels/${encodeURIComponent(channel)}/snapshot`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ catalog }), signal: AbortSignal.timeout(60_000),
  }).catch((error: Error) => { throw new Error(`Could not reach ${base}: ${error.cause ?? error}`); });
  if (!response.ok) throw new Error(`${base} answered ${response.status}: ${(await response.text()).slice(0, 500)}`);
  const snapshot: unknown = await response.json();
  const id = sha(canonical(catalog));
  if (!record(snapshot) || snapshot.v !== 1 || snapshot.catalog !== id || !record(snapshot.bundles)) throw new Error("Unexpected answer from Schmäh");
  return {
    catalog: id,
    bundles: Object.entries(snapshot.bundles).map(([locale, bundle]) => {
      if (localeTag(locale) !== locale || !record(bundle) || bundle.v !== 1 || bundle.catalog !== id || bundle.locale !== locale || !record(bundle.messages) ||
          Object.entries(bundle.messages).some(([key, value]) => !key.split(".").every(safePart) || typeof value !== "string")) {
        throw new Error(`Unexpected bundle for ${locale} from Schmäh`);
      }
      return { locale, revision: sha(canonical(bundle)), messages: bundle.messages as Messages };
    }),
  };
}

async function write(out: string, catalog: string, bundles: { locale: string; revision: string; messages: Messages }[]) {
  await mkdir(out, { recursive: true });
  // A language may be gone since the last time.
  for (const name of await readdir(out)) {
    if (name.endsWith(".js") && (await readFile(join(out, name), "utf8")).startsWith(header)) await rm(join(out, name));
  }
  for (const { locale, messages } of bundles) await writeFile(join(out, `${locale}.js`), `${header}export default ${canonical(messages)};\n`);
  const locales = bundles.map(({ locale, revision }) =>
    `    ${JSON.stringify(locale)}: { revision: ${JSON.stringify(revision)}, load: () => import(${JSON.stringify(`./${locale}.js`)}) },\n`);
  await writeFile(join(out, "index.js"), `${header}export const bundled = {\n  catalog: ${JSON.stringify(catalog)},\n  locales: {\n${locales.join("")}  },\n};\n`);
  await writeFile(join(out, "index.d.ts"), `${header}import type { BundledTranslations } from "@schmaeh/client";\nexport declare const bundled: BundledTranslations;\n`);
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: "string" }, project: { type: "string" }, channel: { type: "string", default: "stable" },
    catalog: { type: "string" }, out: { type: "string" }, empty: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) return console.log(usage);
  const { url, project, channel, out, empty } = values;
  if (!out || !empty && !(url && project && values.catalog)) throw new Error(usage);
  if (empty) return write(out, "", []);
  const input: unknown = JSON.parse(readFileSync(values.catalog === "-" ? 0 : values.catalog!, "utf8"));
  const { catalog, bundles } = await download(url!, project!, channel, record(input) && record(input.catalog) ? input.catalog : input);
  await write(out, catalog, bundles);
  const list = bundles.map(({ locale, messages }) => `${locale} (${Object.keys(messages).length})`).join(", ");
  if (list) console.log(`Bundled ${list}`);
  else console.warn(`Warning: ${project} has no published translations on the channel ${channel}, so none are bundled`);
}

main().catch((error: unknown) => {
  console.error(`schmaeh-bundle: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
