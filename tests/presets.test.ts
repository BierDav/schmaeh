import { expect, test } from "bun:test";
import { builtIn } from "../server/built-in-presets";
import speakers from "../server/speakers.json";
import { dialects, nameIn, sampleTexts, type Preset } from "../shared/presets";
import { concernAbout } from "../shared/texts";
import { knownTag, languageFrom, parentOf } from "../src/languages";

test("comes with presets that hold what they promise", () => {
  expect(new Set(builtIn.map(preset => preset.id)).size).toBe(builtIn.length);
  for (const { id, locale, samples, voice, style, where } of builtIn) {
    expect([id, Intl.getCanonicalLocales(locale)[0]!]).toEqual([id, locale]);
    expect([id, samples.length, samples.every(sample => sample.trim())]).toEqual([id, sampleTexts.length, true]);
    // Somebody who reads them has to know what the language is called, and how it is spoken.
    for (const ui of ["en", "de"] as const) expect([id, nameIn(ui, locale) !== locale]).toEqual([id, true]);
    expect([id, voice.every(text => text.length > 10), voice[0] !== voice[1]]).toEqual([id, true, true]);
    expect([id, Boolean(where || locale in speakers)]).toEqual([id, true]);
    // Two presets of one language differ in how they speak, and say so.
    if (builtIn.filter(preset => preset.locale === locale).findIndex(preset => preset.id === id) > 0) expect([id, Boolean(style)]).toEqual([id, true]);
    // The checks AI's texts go through find nothing in the examples: no "Sie" where the voice says "du", nothing still English.
    for (const [i, source] of sampleTexts.entries()) for (const instructions of voice) expect([id, concernAbout(`example.${i}`, { kind: "text", source }, samples[i]!, { locale, instructions })]).toEqual([id, null]);
  }
  expect(Object.keys(dialects).filter(locale => !builtIn.some(preset => preset.locale === locale))).toEqual([]);
});

test("a voice in the language of the source may leave a text as it is", () => {
  const about = (locale: string) => concernAbout("a.title", { kind: "text", source: "Welcome back, Anna!" }, "Welcome back, Anna!", { locale })?.code;
  expect([about("en"), about("en-GB"), about("en-x-pirate"), about("de"), about("enm")]).toEqual([undefined, undefined, undefined, "english", "english"]);
  const german = (locale: string) => concernAbout("a.title", { kind: "text", source: "Willkommen zurück, Anna!" }, "Willkommen zurück, Anna!", { locale }, "de")?.code;
  expect([german("de-AT"), german("en")]).toEqual([undefined, "english"]);
});

test("a preset becomes a language of the app, or one next to it", () => {
  const preset = (more: Partial<Preset>): Preset => ({
    id: "x", own: false, group: null, locale: "de", name: "German", style: null, where: null, you: null, instructions: "", glossary: {}, samples: [], speakers: null, regions: [], author: null, ...more,
  });
  const german = { locale: "de", name: "German", voice: "Say du." };
  expect(languageFrom(preset({}), [])).toEqual({ locale: "de", name: "German", added: false });
  expect(languageFrom(preset({}), [german]).added).toBe(true);
  const formal = preset({ id: "german-formal", style: "formal", instructions: "Say Sie." });
  expect(languageFrom(formal, [])).toEqual({ locale: "de", name: "German", added: false });
  expect(languageFrom(formal, [{ ...german, voice: formal.instructions }]).added).toBe(true);
  expect(languageFrom(formal, [german])).toEqual({ locale: "de-x-german-formal", name: "German, formal", added: false });
  const both = [german, { ...german, locale: "de-x-german-formal" }];
  expect(languageFrom({ ...formal, name: "Deutsch", style: "förmlich" }, both)).toEqual({ locale: "de-x-german-formal", name: "Deutsch, förmlich", added: true });
  const oma = preset({ own: true, name: "Oma", locale: "de-AT-x-wien" });
  expect(languageFrom(oma, [{ ...german, locale: oma.locale }])).toEqual({ locale: "de-AT-x-oma", name: "Oma", added: false });
  expect(languageFrom(oma, [{ ...german, locale: oma.locale, name: "Oma" }]).added).toBe(true);
  expect(languageFrom(preset({ own: true, name: "おばあちゃん", locale: "ja" }), [{ ...german, locale: "ja" }]).locale).toBe("ja-x-own");
});

test("knows the tag of a language by its name", () => {
  expect(["Klingon", "klingonisch", "French", "français", "Ligurian", "tlh", "Oma"].map(knownTag)).toEqual(["tlh", "tlh", "fr", "fr", "lij", "tlh", undefined]);
  // Something with a language in it is a voice, not that language.
  expect(knownTag("Hofladen Deutsch")).toBeUndefined();
});

test("falls back to what apps fall back to", () => {
  expect(parentOf("de-AT-x-wien", ["de", "de-AT", "fr"])).toBe("de-AT");
  expect(parentOf("de-AT-x-wien", ["de", "fr"])).toBe("de");
  expect(parentOf("fr", ["de-AT"])).toBe("");
  expect(parentOf("de-AT", ["de-AT"])).toBe("");
});
