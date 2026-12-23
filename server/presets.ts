/** Presets for languages: those Schmäh comes with, and those people made. */
import type { SQL } from "bun";
import type { Catalog } from "../packages/client/src/protocol";
import { nameIn, sampleTexts, type Preset } from "../shared/presets";
import { builtIn } from "./built-in-presets";
import type { Translator } from "./settings";
import speakers from "./speakers.json";
import { contextOf, isValidText, sortAnswers, translationInput, type Voice } from "./texts";

const known: Record<string, { people: number; in: string[] }> = speakers;
const counted = (locale: string) => ({ speakers: known[locale]?.people ?? null, regions: known[locale]?.in ?? [] });

const own = (row: Record<string, any>): Preset => ({
  id: row.id, revision: row.revision, own: true, group: null, locale: row.locale, name: row.name, style: null, where: null, you: null,
  instructions: row.instructions, glossary: row.glossary ?? {}, samples: row.samples ?? [], ...counted(row.locale), author: row.author,
});

/** Every preset, people's own first. */
export async function listPresets(db: SQL, ui: "en" | "de"): Promise<Preset[]> {
  const rows = await db`SELECT id, name, locale, instructions, glossary, samples, author, updated_at::text AS revision FROM presets ORDER BY lower(name), id` as Record<string, any>[];
  const at = ui === "de" ? 1 : 0;
  return [...rows.map(own), ...builtIn.map((preset): Preset => ({
    id: preset.id, own: false, group: preset.group, locale: preset.locale, name: nameIn(ui, preset.locale), style: preset.style?.[at] ?? null, where: preset.where?.[at] ?? null,
    you: preset.you || null, instructions: preset.voice[at], glossary: {}, samples: preset.samples, ...counted(preset.locale), author: null,
  }))];
}

export type PresetInput = { name?: string; locale?: string; instructions?: string; glossary?: Record<string, string>; samples?: string[] };

/** The examples somebody sends along, or undefined when they are not all there. */
export const readSamples = (input: unknown): string[] | undefined =>
  (Array.isArray(input) && input.length === sampleTexts.length && input.every(text => isValidText(text) && text.trim() && text.length <= 1000) ? input as string[] : undefined);

export async function createPreset(db: SQL, input: PresetInput & { name: string; locale: string }, author: string | null): Promise<Preset> {
  const [row] = await db`INSERT INTO presets (id, name, locale, instructions, glossary, samples, author)
    VALUES (${`own-${crypto.randomUUID().slice(0, 13)}`}, ${input.name}, ${input.locale}, ${input.instructions ?? ""}, ${JSON.stringify(input.glossary ?? {})}::text::jsonb,
      ${JSON.stringify(input.samples ?? [])}::text::jsonb, ${author}) RETURNING *, updated_at::text AS revision`;
  return own(row);
}

/** Changes what is given. Examples of a voice that is no longer the same would be untrue, so they go. */
export async function updatePreset(db: SQL, id: string, input: PresetInput, ifRevision?: string): Promise<Preset | "changed" | undefined> {
  return await db.begin(async tx => {
    const [row] = await tx`SELECT *, updated_at::text AS revision FROM presets WHERE id = ${id} FOR UPDATE`;
    if (!row) return undefined;
    if (ifRevision !== undefined && ifRevision !== row.revision) return "changed";
    const next = { name: input.name ?? row.name, locale: input.locale ?? row.locale, instructions: input.instructions ?? row.instructions, glossary: input.glossary ?? row.glossary ?? {} };
    const same = Bun.deepEquals([next.locale, next.instructions, next.glossary], [row.locale, row.instructions, row.glossary ?? {}]);
    const [saved] = await tx`UPDATE presets SET name = ${next.name}, locale = ${next.locale}, instructions = ${next.instructions}, glossary = ${JSON.stringify(next.glossary)}::text::jsonb,
      samples = ${JSON.stringify(input.samples ?? (same ? row.samples ?? [] : []))}::text::jsonb, updated_at = now() WHERE id = ${id} RETURNING *, updated_at::text AS revision`;
    return own(saved);
  });
}

export async function removePreset(db: SQL, id: string): Promise<boolean> {
  return (await db`DELETE FROM presets WHERE id = ${id} RETURNING id`).length > 0;
}

const examples: Catalog = { v: 1, sourceLocale: "en", entries: Object.fromEntries(sampleTexts.map((source, i) => [["greeting.title", "basket.empty", "settings.save", "form.error"][i]!, { kind: "text", source }])) };

/** `sampleTexts` as AI says them in a voice; undefined when it got one of them wrong. */
export async function writeSamples(translate: Translator, voice: Voice): Promise<string[] | undefined> {
  const keys = Object.keys(examples.entries);
  const output = await translate(examples.sourceLocale, voice.locale, keys.map(key => translationInput(key, examples.entries[key]!)), contextOf(voice));
  const { good } = sortAnswers(examples, keys, output, voice);
  return keys.every(key => good[key]) ? keys.map(key => good[key]!.value) : undefined;
}
