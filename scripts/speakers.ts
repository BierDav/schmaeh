/**
 * Writes server/speakers.json: how many people know each language of the built-in presets, and where most of them live.
 * The numbers are CLDR's (Unicode License). Run it again after adding a preset: `bun scripts/speakers.ts`.
 */
import { builtIn } from "../server/built-in-presets";

const source = "https://cdn.jsdelivr.net/npm/cldr-core@47.0.0/supplemental/territoryInfo.json";
type Territory = { _population: string; languagePopulation?: Record<string, { _populationPercent: string; _officialStatus?: string }> };
const { supplemental } = await (await fetch(source)).json() as { supplemental: { territoryInfo: Record<string, Territory> } };

const result: Record<string, { people: number; in: string[] }> = {};
for (const locale of new Set(builtIn.map(preset => preset.locale))) {
  // A dialect says itself where it is spoken; nobody counts who knows it.
  if (/-x-|-simple$|-valencia$/.test(locale)) continue;
  const { language, script, region } = new Intl.Locale(locale);
  const full = new Intl.Locale(locale).maximize();
  const wanted = [script && `${language}_${script}`, full.script === "Hant" && `${language}_Hant`, language].filter(Boolean) as string[];
  const found = Object.entries(supplemental.territoryInfo).flatMap(([place, { _population, languagePopulation = {} }]) => {
    if (region && /^[A-Z]{2}$/.test(region) && region !== place) return [];
    if (region === "419" && !["MX", "GT", "HN", "SV", "NI", "CR", "PA", "CU", "DO", "PR", "CO", "VE", "EC", "PE", "BO", "PY", "UY", "AR", "CL"].includes(place)) return [];
    const share = wanted.map(tag => languagePopulation[tag]).find(Boolean);
    return share ? [{ place, official: ({ official: 20, de_facto_official: 20, official_regional: 10 } as Record<string, number>)[share._officialStatus ?? ""], people: Number(_population) * Number(share._populationPercent) / 100 }] : [];
  }).sort((a, b) => b.people - a.people);
  const people = Math.round(found.reduce((sum, item) => sum + item.people, 0));
  // Three places at most: the one with most people, and those where the language is official and a twentieth of everybody lives
  // (a tenth where it is official in a part of the country only). German is at home in Austria, although more people in the
  // Netherlands learned it.
  const home = found.filter((item, i) => !i || (item.official && item.people >= people / item.official));
  if (people >= 1000) result[locale] = { people, in: home.slice(0, 3).map(item => item.place) };
}
await Bun.write(new URL("../server/speakers.json", import.meta.url), `{\n${Object.entries(result).map(([tag, value]) => `  ${JSON.stringify(tag)}: ${JSON.stringify(value)}`).join(",\n")}\n}\n`);
console.log(`${Object.keys(result).length} languages`);
