/** Languages people can pick, and how a dialect without an official name gets its technical one. */
import { t, languageName, type Key } from "./i18n";

export type Suggestion = { locale: string; name: string; parentLocale: string; instructions: string };

const common = ["de-AT", "de", "fr", "it", "es", "hu", "cs", "sk", "sl", "hr", "pl", "nl", "pt", "tr", "uk", "ro", "sv", "da", "ja", "de-CH", "en-GB", "bg", "el", "fi", "nb", "sr", "ar", "ko", "zh"];

const dialects: { locale: string; name: Key; voice: Key }[] = [
  { locale: "de-AT-x-wien", name: "dialectViennese", voice: "voiceViennese" },
  { locale: "de-AT-x-mundart", name: "dialectAustrian", voice: "voiceAustrianDialect" },
];

const inLanguage = (ui: string, locale: string) => { try { return new Intl.DisplayNames([ui], { type: "language" }).of(locale); } catch { return undefined; } };
/** What the two dialects are called when they were added in the interface's other language. */
const dialectNames: Record<string, string[]> = { "de-AT-x-wien": ["Viennese", "Wienerisch"], "de-AT-x-mundart": ["Austrian dialect", "Österreichischer Dialekt"] };
/** Dialects people type in themselves, in either language of the interface. */
const regions: [name: Key, english: string, german: string][] = [
  ["dialectStyrian", "Styrian", "Steirisch"], ["dialectTyrolean", "Tyrolean", "Tirolerisch"], ["dialectCarinthian", "Carinthian", "Kärntnerisch"],
  ["dialectUpperAustrian", "Upper Austrian", "Oberösterreichisch"], ["dialectSalzburg", "Salzburg dialect", "Salzburgerisch"], ["dialectVorarlberg", "Vorarlberg dialect", "Vorarlbergerisch"],
];

/** A language that still has the name Schmäh gave it is shown in the language of the interface; a name somebody chose stays. */
export function shownName(locale: string, stored: string): string {
  const dialect = dialects.find(item => item.locale === locale);
  // A language that only has texts was never given a name, only its tag.
  if (dialect) return stored === locale || dialectNames[locale]!.includes(stored) ? t(dialect.name) : stored;
  if (stored === locale && !locale.includes("-x-")) return languageName(locale);
  const region = regions.find(([, ...names]) => names.includes(stored));
  if (region) return t(region[0]);
  return stored && ["en", "de", "de-AT"].some(ui => inLanguage(ui, locale) === stored) ? languageName(locale) : stored;
}

export function suggestions(taken: string[]): Suggestion[] {
  const plain = common.slice(0, 5).map((locale): Suggestion => ({ locale, name: languageName(locale), parentLocale: "", instructions: locale === "de-AT" ? t("voiceAustrian") : "" }));
  const spoken = dialects.map((item): Suggestion => ({ locale: item.locale, name: t(item.name), parentLocale: taken.includes("de-AT") ? "de-AT" : "", instructions: t(item.voice) }));
  return [plain[0]!, ...spoken, ...plain.slice(1)].filter(item => !taken.includes(item.locale));
}

/** Names of all languages, in English, German and the language itself, with their tags. Two letters are enough for almost all of them. */
let tags: Map<string, string> | undefined;
function tagOf(wanted: string): string | undefined {
  const [english, german] = ["en", "de"].map(ui => new Intl.DisplayNames([ui], { type: "language", fallback: "none" }));
  if (!tags) {
    tags = new Map();
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    for (const tag of ["en-US", "pt-BR", "pt-PT", "es-419", "es-MX", "fr-CA", "fr-CH", "zh-Hans", "zh-Hant", "fil", "gsw", "yue", "nds", "hsb", ...letters.flatMap(a => letters.map(b => a + b))]) {
      const name = Intl.getCanonicalLocales(tag)[0] === tag && english!.of(tag);
      if (name) for (const known of [name, german!.of(tag), inLanguage(tag, tag)]) if (known && !tags.has(known.toLowerCase())) tags.set(known.toLowerCase(), tag);
    }
  }
  if (tags.has(wanted)) return tags.get(wanted);
  // Somebody who knows the tag can type it.
  if (/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(wanted)) try { const [tag] = Intl.getCanonicalLocales(wanted); if (english!.of(tag!.split("-")[0]!)) return tag; } catch {}
}

/** "French" is fr; "Styrian" is nobody's official language, so it becomes a dialect of what it is based on. */
export function localeFor(name: string, parentLocale: string): string {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return "";
  for (const tag of common) {
    const own = (() => { try { return new Intl.DisplayNames([tag], { type: "language" }).of(tag)?.toLowerCase(); } catch { return undefined; } })();
    if (languageName(tag).toLowerCase() === wanted || own === wanted) return tag;
  }
  const tag = tagOf(wanted);
  if (tag) return tag;
  const words = wanted.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").split(/[^a-z0-9]+/).filter(Boolean).map(word => word.slice(0, 8));
  const base = parentLocale.replace(/-x-.*$/, "") || "de-AT";
  return words.length ? `${base}-x-${words.slice(0, 3).join("-")}` : "";
}
