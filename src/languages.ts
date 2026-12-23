/** What languages are called, and how one without an official name gets its tag. */
import { localeTag } from "../packages/client/src/protocol";
import { languageNames } from "../shared/language-names";
import { dialects, nameIn, presetTitle, type Preset } from "../shared/presets";
import { languageName, spoken } from "./i18n";

declare const __SCHMAEH_LANGUAGES__: ReturnType<typeof languageNames>;
const names = typeof __SCHMAEH_LANGUAGES__ === "undefined" ? languageNames() : __SCHMAEH_LANGUAGES__;

const inLanguage = (ui: string, locale: string) => { try { return new Intl.DisplayNames([ui], { type: "language" }).of(locale); } catch { return undefined; } };
/** Which of the two languages that presets are written in fits the interface. */
export const presetLanguage = () => (spoken().startsWith("de") ? "de" : "en");
/** A language in the language of the interface, also when only Schmäh has a name for it. */
export function nameOf(locale: string) {
  if (dialects[locale]) return nameIn(presetLanguage(), locale);
  const local = languageName(locale);
  return local === locale ? names[locale]?.[presetLanguage() === "de" ? 1 : 0] ?? locale : local;
}

/** A language that still has the name Schmäh gave it is shown in the language of the interface; a name somebody chose stays. */
export function shownName(locale: string, stored: string): string {
  // A language that only has texts was never given a name, only its tag.
  if (stored === locale) return dialects[locale] || !locale.includes("-x-") ? nameOf(locale) : stored;
  const known = dialects[locale]?.includes(stored) ? locale : Object.keys(dialects).find(tag => dialects[tag]!.includes(stored));
  if (known) return nameOf(known);
  return stored && (names[locale]?.includes(stored) || ["en", "de", "de-AT"].some(ui => inLanguage(ui, locale) === stored)) ? nameOf(locale) : stored;
}

/** Names of all languages, in English, German and the language itself, with their tags. */
const tags = new Map<string, string>();
export const namesFor = (locale: string) => [...(dialects[locale] ?? []), ...(names[locale.replace(/-x-.*$/, "")] ?? []), ...(names[locale.split("-")[0]!] ?? [])];
for (const [tag, labels] of [...Object.entries(dialects), ...Object.entries(names)]) {
  for (const label of labels) if (!tags.has(label.toLowerCase())) tags.set(label.toLowerCase(), tag);
}

/** The tag of a language that has a name of its own: "French" is fr. */
export function knownTag(name: string): string | undefined {
  const wanted = name.trim().toLowerCase();
  if (tags.has(wanted)) return tags.get(wanted);
  if (/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(wanted)) {
    try {
      const tag = new Intl.Locale(wanted);
      if (Object.hasOwn(names, tag.language)) return localeTag(wanted);
    } catch { /* An invented name can start like a tag. */ }
  }
}

/** What nobody has a tag for becomes a dialect of what it is based on. Apps then use the texts of that language where one is missing. */
export function dialectTag(name: string, basis: string): string {
  const words = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").split(/[^a-z0-9]+/).filter(Boolean).map(word => word.slice(0, 8));
  // A name in other letters leaves nothing a tag may contain.
  const own = words.length ? words.slice(0, 3).join("-") : name.trim() ? "own" : "";
  return own && `${basis.replace(/-x-.*$/, "") || "de-AT"}-x-${own}`;
}

export const localeFor = (name: string, basis: string): string => knownTag(name) ?? dialectTag(name, basis);

/** The language apps fall back to: the same tag, cut shorter and shorter (as packages/client does). */
export function parentOf(locale: string, languages: string[]): string {
  for (const parts = new Intl.Locale(locale).baseName.split("-"); parts.length; parts.pop()) {
    const tag = parts.join("-");
    if (tag !== locale && languages.includes(tag)) return tag;
  }
  return "";
}

/** A second voice for a language gets a tag of its own. Its tag must stay the same in both UI languages. */
export function languageFrom(preset: Preset, taken: { locale: string; name: string; voice: string }[]) {
  const existing = taken.find(item => item.locale === preset.locale);
  const same = existing && (preset.own ? existing.name === preset.name : existing.voice === preset.instructions);
  const secondary = existing && !same && (preset.own || preset.style);
  const locale = secondary ? dialectTag(preset.own ? preset.name : preset.id, preset.locale) : preset.locale;
  const name = secondary ? presetTitle(preset) : preset.name;
  return { locale, name, added: taken.some(item => item.locale === locale) };
}
