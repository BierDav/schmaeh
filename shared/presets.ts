/**
 * Presets: ready-made voices for languages. Schmäh comes with some (server/built-in-presets.ts), and people make their
 * own. A language that is added from a preset gets a copy of it, so changing one later changes no app.
 */
export type PresetGroup = "german" | "english" | "romance" | "north" | "east" | "middle" | "asia" | "africa" | "pacific" | "fun";
export const presetGroups: PresetGroup[] = ["german", "english", "romance", "north", "east", "middle", "asia", "africa", "pacific", "fun"];

export type Preset = {
  id: string;
  /** Made by somebody here; only these can be changed. */
  own: boolean;
  group: PresetGroup | null;
  /** The tag a language gets from it, e.g. de-AT-x-wien. */
  locale: string;
  /** What the language is then called. */
  name: string;
  /** What sets it apart from the plain preset of the same language, e.g. "formal". */
  style: string | null;
  /** Where it is spoken or who it is for, when the numbers below do not say so. */
  where: string | null;
  /** The word it speaks to people with. */
  you: string | null;
  instructions: string;
  glossary: Record<string, string>;
  /** `sampleTexts` in this voice, in the same order; empty until AI has written them. */
  samples: string[];
  /** How many people know the language, and where most of them live (CLDR). */
  speakers: number | null;
  regions: string[];
  author: string | null;
  /** Used when saving examples that were generated in the background. */
  revision?: string;
};

/** What every preset is heard with: a greeting, a sentence, a button and an error. */
export const sampleTexts = [
  "Welcome back, Anna!",
  "Your basket is still empty. Have a look around!",
  "Save changes",
  "That didn’t work. Please try again.",
] as const;

/** What the runtime has no name for, in English and in German. */
export const dialects: Record<string, [english: string, german: string]> = {
  "de-AT-x-wien": ["Viennese", "Wienerisch"],
  "de-AT-x-mundart": ["Austrian dialect", "Österreichischer Dialekt"],
  "de-AT-x-styrian": ["Styrian", "Steirisch"],
  "de-AT-x-tyrolean": ["Tyrolean", "Tirolerisch"],
  "de-AT-x-carinthi": ["Carinthian", "Kärntnerisch"],
  "de-AT-x-upper-austrian": ["Upper Austrian", "Oberösterreichisch"],
  "de-AT-x-salzburg": ["Salzburg dialect", "Salzburgerisch"],
  "de-AT-x-vorarlbe": ["Vorarlberg dialect", "Vorarlbergerisch"],
  "de-AT-x-ober": ["Grumpy Viennese waiter", "Grantiger Wiener Ober"],
  "de-AT-x-hofburg": ["Imperial court", "Kaiserhof"],
  "de-simple": ["Easy German", "Leichte Sprache"],
  "de-x-bairisch": ["Bavarian", "Bairisch"],
  "de-x-fraenkis": ["Franconian", "Fränkisch"],
  "de-x-schwaebi": ["Swabian", "Schwäbisch"],
  "de-x-pfaelzis": ["Palatine German", "Pfälzisch"],
  "de-x-hessisch": ["Hessian", "Hessisch"],
  "de-x-koelsch": ["Kölsch", "Kölsch"],
  "de-x-ruhrpott": ["Ruhr German", "Ruhrdeutsch"],
  "de-x-berlin": ["Berlin dialect", "Berlinerisch"],
  "de-x-saechsis": ["Saxon", "Sächsisch"],
  "de-x-norddeut": ["Northern German", "Norddeutsch"],
  "de-CH-x-zueri": ["Zurich German", "Züritüütsch"],
  "de-CH-x-baern": ["Bernese German", "Bärndütsch"],
  "en-IE": ["Irish English", "Irisches Englisch"],
  "en-x-formal": ["Formal English", "Förmliches Englisch"],
  "en-simple": ["Plain English", "Einfaches Englisch"],
  "en-US-x-texas": ["Texan", "Texanisch"],
  "en-GB-x-cockney": ["Cockney", "Cockney"],
  "en-x-pirate": ["Pirate", "Piratisch"],
  "en-x-bard": ["Shakespeare", "Shakespeare"],
  "fr-CA-x-quebec": ["Québécois", "Québécois"],
  "fr-BE": ["Belgian French", "Belgisches Französisch"],
  "it-x-romano": ["Romanesco", "Römisch"],
  "es-AR": ["Argentinian Spanish", "Argentinisches Spanisch"],
  "es-CO": ["Colombian Spanish", "Kolumbianisches Spanisch"],
  "es-CL": ["Chilean Spanish", "Chilenisches Spanisch"],
  "ca-valencia": ["Valencian", "Valencianisch"],
  "nl-BE": ["Flemish", "Flämisch"],
  "szl": ["Silesian", "Oberschlesisch"],
  "sr-Latn": ["Serbian (Latin)", "Serbisch (lateinisch)"],
  "hi-Latn": ["Hinglish", "Hinglish"],
  "ar-EG": ["Egyptian Arabic", "Ägyptisches Arabisch"],
  "ar-LB": ["Levantine Arabic", "Levantinisches Arabisch"],
  "ar-SA": ["Gulf Arabic", "Golf-Arabisch"],
  "ar-MA": ["Moroccan Arabic", "Marokkanisches Arabisch"],
  "zh-TW": ["Chinese (Taiwan)", "Chinesisch (Taiwan)"],
  "zh-HK": ["Chinese (Hong Kong)", "Chinesisch (Hongkong)"],
  "ja-x-kansai": ["Kansai dialect", "Kansai-Dialekt"],
};

/** The name of a language in English or German. */
export function nameIn(ui: "en" | "de", locale: string): string {
  const known = dialects[locale];
  if (known) return known[ui === "de" ? 1 : 0];
  try { return new Intl.DisplayNames([ui], { type: "language" }).of(locale) ?? locale; } catch { return locale; }
}

/** A preset as it is listed: "German, formal". */
export const presetTitle = (preset: Pick<Preset, "name" | "style">) => (preset.style ? `${preset.name}, ${preset.style}` : preset.name);
