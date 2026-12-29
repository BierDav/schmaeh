/**
 * What Schmäh knows about a text without asking anyone: which part of the app it belongs to, what it
 * probably is (a title, a button, an error), how it reads with real values in it, and what looks odd
 * about a translation. Used by the server, which stores the oddities, and by the UI, which shows them.
 */
import { IcuType, parseIcu, type IcuNode } from "../packages/client/src/icu";
import type { Entry } from "../packages/client/src/protocol";

export type Origin = "ai" | "human" | "cli";

/** Why a person should look at a translation. */
export type ConcernCode = "formal" | "informal" | "glossary" | "long" | "english" | "ambiguous" | "replaced";
export type Concern = { code: ConcernCode; detail: Record<string, string> };

/** One text in one language, as `texts.list` returns it. */
export type Text = {
  key: string;
  kind: "text" | "template" | "icu";
  source: string;
  context?: string;
  args?: { name: string; type: "string" | "number" }[];
  value: string | null;
  /** Whether apps show exactly this value right now. An agent's texts go live when it has finished. */
  live: boolean;
  origin: Origin | null;
  author: string | null;
  updatedAt: string | null;
  concern: Concern | null;
  checkedAt: string | null;
  checkedBy: string | null;
  /** What AI wrote for a missing text, when it could not be used. */
  rejected: string | null;
  /** What the language this one is based on says. */
  parentValue: string | null;
};

/** Whether nobody has looked at what AI wrote. */
export const unseen = (text: Pick<Text, "origin" | "checkedAt" | "value">) => text.value !== null && text.origin === "ai" && !text.checkedAt;
export const needsLook = (text: Pick<Text, "origin" | "checkedAt" | "value" | "concern" | "rejected">) =>
  (text.value === null ? text.rejected !== null : text.concern !== null && !text.checkedAt);
/** Whether somebody should still say that a text is right: AI wrote it, or it no longer fits the voice. */
export const waits = (text: Pick<Text, "origin" | "checkedAt" | "value" | "concern" | "rejected">) => text.value !== null && (unseen(text) || needsLook(text));

/** The words of a key: `checkout.voucher.applyNow` is checkout, voucher, apply, now. */
export function keyWords(key: string): string[] {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[.\s_$-]+/).filter(Boolean).map(word => word.toLowerCase());
}

const sentenceCase = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1);

/**
 * Groups texts by the part of the app they belong to. Dotted keys use their first segment; flat keys such as
 * `accountProxyUrl` use their first word when at least three share it. The rest has the empty name.
 */
export function partsOf(keys: readonly string[]): Map<string, string> {
  const first = (key: string) => (key.includes(".") ? key.slice(0, key.indexOf(".")) : keyWords(key)[0] ?? "");
  const count = new Map<string, number>();
  for (const key of keys) count.set(first(key), (count.get(first(key)) ?? 0) + 1);
  return new Map(keys.map(key => [key, key.includes(".") || (count.get(first(key)) ?? 0) >= 3 ? first(key) : ""]));
}

export const partName = (part: string) => sentenceCase(keyWords(part).join(" "));

export type Role = "title" | "body" | "action" | "secondary" | "label" | "placeholder" | "error" | "hint" | "nav" | "subject" | "item";

/** What a text probably is, from the last word of its key and from the English. */
export function roleOf(key: string, source: string): Role {
  const words = keyWords(key);
  const last = words.at(-1) ?? "";
  if (words.includes("nav") || words.includes("tab") || words.includes("tabs") || words.includes("menu")) return "nav";
  if (/^(subject)$/.test(last)) return "subject";
  if (/^(title|heading|headline|greeting|question)$/.test(last)) return "title";
  if (/^(placeholder)$/.test(last)) return "placeholder";
  if (/^(label|name|email|phone)$/.test(last)) return "label";
  if (/^(error|invalid|failed|wrong|problem)$/.test(last)) return "error";
  if (/^(hint|help|note|description|subtitle)$/.test(last)) return "hint";
  if (/^(cancel|keep|decline|close|later|skip|back)$/.test(last)) return "secondary";
  if (/^(action|submit|confirm|button|save|add|send|start|open|create|remove|delete|retry|apply|accept|join|write|share|follow|resend|cta|invite|reserve|reset|order|pay)$/.test(last)) {
    return source.length <= 40 ? "action" : "body";
  }
  if (/^(body|text|message|answer|intro|lead|directions)$/.test(last)) return "body";
  if (/[.!?…]$/.test(source) && source.split(/\s+/).length > 4) return "body";
  return "item";
}

/** Texts that sit in the same place, e.g. everything under `checkout.voucher`. */
export function placeOf(key: string): string {
  const dot = key.lastIndexOf(".");
  if (dot > 0) return key.slice(0, dot);
  const words = keyWords(key);
  return words.slice(0, Math.max(1, words.length - 1)).join(" ");
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Where [sample] is a word or a number of its own; "3" is not part of "30". */
const alone = (sample: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(sample)}(?![\\p{L}\\p{N}])`, "gu");
const standsIn = (text: string, sample: string) => alone(sample).test(text);

// Sample the same event, product and amount in each language. Names are proper names.
const words: Record<string, [few: string, honey: string, apricot: string, milk: string]> = {
  en: ["few", "honey", "apricot", "milk"], de: ["wenige", "Honig", "Marille", "Milch"],
  fr: ["quelques-uns", "miel", "abricot", "lait"], es: ["pocos", "miel", "albaricoque", "leche"],
  it: ["pochi", "miele", "albicocca", "latte"], pl: ["kilka", "miód", "morela", "mleko"],
  pt: ["poucos", "mel", "damasco", "leite"], cs: ["několik", "med", "meruňka", "mléko"],
  ru: ["несколько", "мёд", "абрикос", "молоко"],
};
const samples: [pattern: RegExp, example: string | ((locale: string) => string)][] = [
  [/\bwhen\b/, locale => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-1, "day")],
  [/\bdate\b/, locale => new Date(2026, 4, 15).toLocaleDateString(locale, { day: "numeric", month: "long" })],
  [/\b(day|weekday)\b/, locale => new Date(2026, 4, 15).toLocaleDateString(locale, { weekday: "long" })],
  [/\b(time|from|start|opens)\b/, locale => clock(9, locale)], [/\b(to|until|end|closes)\b/, locale => clock(13, locale)],
  [/\b(price|amount|cost|sum|fee|deposit)\b/, locale => price(12.5, locale)],
  [/\b(language|locale|parent)\b/, locale => new Intl.DisplayNames(locale, { type: "language" }).of("de")!],
  [/^branch$/, "main"], [/^channel$/, "stable"], [/^host$/, "example.com"],
  [/^form$/, locale => examples(locale)[0]], [/\b(product|item)\b/, locale => examples(locale)[1]],
  [/\b(query|search|term)\b/, locale => examples(locale)[2]], [/\ballergens\b/, locale => examples(locale)[3]],
  [/\b(days|count|number|attempts?|tries|size|quantity|items|n|at|done)\b/, "3"], [/\btotal\b/, "10"],
  [/\bhours\b/, "4"], [/\bminutes\b/, "20"], [/\b(height|altitude)\b/, locale => (1830).toLocaleString(locale)], [/\b(distance|km)\b/, "12"],
  [/\be?mail\b/, "anna@example.com"], [/\b(summit|mountain|peak|hut)\b/, "Schneeberg"], [/\bregion\b/, "Waldviertel"],
  [/\b(village|city|town|place)\b/, "Retz"], [/\b(farm|company|shop|host)\b/, "Hof Huber"], [/\b(film|movie)\b/, "Casablanca"],
  [/\b(project|app|repo|repository)\b/, "Hofladen"], [/\b(user|username|name|person|author|mechanic|friend)\b/, "Anna"],
];
// Where no word is known, show a quantity or the item itself.
const examples = (locale: string) => words[locale.split("-")[0]!] ?? [`${(2).toLocaleString(locale)}–${(4).toLocaleString(locale)}`, "🍯", "🍑", "🥛"] as const;
const price = (amount: number, locale: string) => amount.toLocaleString(locale, { style: "currency", currency: "EUR" }).replace(/\u00a0/g, " ");
const clock = (hour: number, locale: string) => new Date(2026, 4, 15, hour).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/** A believable value for a placeholder, so people see a sentence instead of `{{ count }}`. */
export function sampleValue(name: string, locale: string): string {
  const label = keyWords(name).join(" ");
  const sample = samples.find(([pattern]) => pattern.test(label))?.[1];
  return typeof sample === "function" ? sample(locale) : sample ?? (label || name);
}

const instead: Record<string, string[]> = { "3": ["4", "5", "6", "7"], "12": ["14", "16"], "4": ["5", "6"], Anna: ["Toni", "Mizzi"] };
/** Give each value a distinct sample that is not already part of the fixed text. */
function samplesFor(names: string[], locale: string, fixed = ""): Map<string, string> {
  const result = new Map<string, string>();
  for (const name of [...new Set(names)].sort()) {
    const first = sampleValue(name, locale), taken = [...result.values()];
    const alternatives = first.includes("€") ? [price(8.9, locale), price(3.2, locale)] : instead[first] ?? [];
    result.set(name, [first, ...alternatives, name].find(sample => !taken.includes(sample) && !standsIn(fixed, sample)) ?? name);
  }
  return result;
}
const valueIn = /\{\{\s*(\w+)\s*\}\}/g;
/** The sample for every value of a template. */
export const templateSamples = (source: string, locale: string) => samplesFor([...source.matchAll(valueIn)].map(match => match[1]!), locale, source.replace(valueIn, " "));

/** A stretch of readable text; `name` marks a value the app fills in. */
export type Piece = { text: string; name?: string };

function icuPieces(nodes: IcuNode[], count: number, locale: string, arg?: string): Piece[] {
  return nodes.flatMap((node): Piece[] => {
    if (node.type === IcuType.literal) return [{ text: node.value }];
    if (node.type === IcuType.pound) return [{ text: new Intl.NumberFormat(locale).format(count), name: arg }];
    if (node.type === IcuType.argument) return [{ text: sampleValue(node.value, locale), name: node.value }];
    if (node.type === IcuType.plural || node.type === IcuType.select) {
      const options = node.options;
      const chosen = node.type === IcuType.select ? Object.values(options)[0]
        : options[`=${count}`] ?? options[new Intl.PluralRules(locale, { type: node.pluralType }).select(count)] ?? options.other;
      return chosen ? icuPieces(chosen.value, count, locale, node.value) : [];
    }
    return [];
  });
}

/** How a text reads on the screen, with sample values. [count] chooses the plural. */
export function readable(kind: Text["kind"], value: string, count = 3, locale = "en"): Piece[] {
  if (kind === "icu") {
    try { return icuPieces(parseIcu(value, { requiresOtherClause: false }), count, locale); } catch { return [{ text: value }]; }
  }
  // Nobody types here, so a sample may well stand next to the same word.
  return pieces(value, samplesFor([...value.matchAll(valueIn)].map(match => match[1]!), locale));
}

/** A template as it is shown and typed: samples where the app fills values in. What the source does not know stays as it is. */
export const fieldPieces = (source: string, value: string, locale = "de"): Piece[] => pieces(value, templateSamples(source, locale));

function pieces(value: string, samples: Map<string, string>): Piece[] {
  return value.split(/(\{\{\s*\w+\s*\}\})/).filter(Boolean).map(part => {
    const name = /^\{\{\s*(\w+)\s*\}\}$/.exec(part)?.[1], sample = name && samples.get(name);
    return sample ? { text: sample, name } : { text: part };
  });
}

export const plain = (kind: Text["kind"], value: string, count = 3, locale = "en") => readable(kind, value, count, locale).map(piece => piece.text).join("");

/** Which counts are worth showing for a plural: one and several, and none when the app treats it specially. */
export function pluralCounts(source: string): number[] {
  if (!/, plural,/.test(source)) return [];
  return [...(/=0\s*\{/.test(source) ? [0] : []), 1, 3];
}

/** Only letters and numbers, and "ü" like "ue" and "u", because not everybody has it on the keyboard. */
const letters = (text: string) => text.toLowerCase().replace(/ä|ae/g, "a").replace(/ö|oe/g, "o").replace(/ü|ue/g, "u").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A pattern for PostgreSQL that finds a word however its umlauts are typed. */
export const loosely = (word: string) => escape(word.toLowerCase()).replace(/ä|ae|ö|oe|ü|ue|ß|ss|[aou]/g, part => (
  /^[äa]/.test(part) ? "(ä|ae|a)" : /^[öo]/.test(part) ? "(ö|oe|o)" : /^[üu]/.test(part) ? "(ü|ue|u)" : "(ß|ss)"
));

/**
 * How well a stored text matches what somebody saw in an app, 0 to 1. What they saw has real values in it, so a
 * placeholder matches anything and a plural matches each of its forms.
 */
export function matchSeen(kind: Text["kind"], value: string, seen: string, locale = "en"): number {
  const query = letters(seen);
  if (!query) return 0;
  const forms = kind === "icu" ? [0, 1, 3].map(count => readable(kind, value, count, locale)) : [readable(kind, value, 3, locale)];
  let best = 0;
  for (const pieces of forms) {
    const text = letters(pieces.map(piece => piece.text).join(""));
    if (text === query) return 1;
    // A value can be anything, so what is fixed must not be next to nothing.
    const fixed = letters(pieces.filter(piece => !piece.name).map(piece => piece.text).join(" "));
    if (fixed.length >= 4 && pieces.some(piece => piece.name)) {
      const pattern = pieces.map(piece => (piece.name ? "\u0001" : escape(letters(piece.text)))).filter(Boolean).join(" ").replace(/ ?\u0001 ?/g, "(?: ?.+? ?)");
      if (new RegExp(`^${pattern}$`, "u").test(query)) return 0.98;
    }
    if (query.length >= 3 && ` ${text} `.includes(` ${query} `)) best = Math.max(best, 0.9);
    else if (query.length >= 3 && text.includes(query)) best = Math.max(best, 0.8);
    const words = query.split(" ");
    const present = new Set(text.split(" "));
    const hits = words.filter(word => present.has(word)).length;
    // Finding all their words counts for more than a text without any others.
    best = Math.max(best, (hits / words.length) * 0.55 + (hits / Math.max(words.length, present.size)) * 0.2);
  }
  return best;
}

/** English interface words that are two different words in most other languages. src/words.ts says what each can mean. */
export const twoMeanings = [
  "book", "call", "check", "clear", "close", "contact", "copy", "date", "display", "drop", "exit", "file", "follow", "free", "left", "light", "like",
  "match", "open", "order", "play", "post", "record", "report", "return", "right", "save", "set", "share", "sort", "sound", "terms", "track", "type",
  "view", "vote",
] as const;

/** Whether a text uses a word, in whatever form grammar asks for: "Kiste" in "Kisten", "Korb" in "Körbe", "bestellen" in "bestellt". */
function usesWord(value: string, word: string): boolean {
  const flat = (text: string) => text.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u");
  const wanted = flat(word.trim());
  return flat(value).includes(wanted.length > 5 ? wanted.replace(/en$/, "") : wanted);
}

/** Whether a voice says du or Sie. What stands after "never" or "not" is what it does not say. */
export function addressOf(instructions: string): "du" | "Sie" | undefined {
  const refused = /\b(?:never|not|no|don['’]t(?: say| use)?|instead of|rather than|without|nie|niemals|nicht|kein|statt|ohne)\s+["“”„'‘’‚]?(du|Sie)\b/giu;
  const says = instructions.replace(refused, ""), not = [...instructions.matchAll(refused)].map(match => match[1]!.toLowerCase());
  if (/\b(du|informal|duzen?)\b/i.test(says)) return "du";
  if (/["“„'‘‚]Sie\b|\b(?:[Pp]er|[Ss]ay|[Ss]ag|[Uu]se|[Mm]it) Sie\b|\bsiezen?\b|\bformal\b|\bförmlich\b/iu.test(says)) return "Sie";
  return not.includes("sie") ? "du" : not.includes("du") ? "Sie" : undefined;
}

/**
 * What looks odd about a translation AI wrote. Cheap checks for the ways models go wrong in interface texts; only the
 * first finding counts, because one reason is enough to look.
 */
export function concernAbout(key: string, entry: Entry, value: string, voice: { instructions?: string; glossary?: Record<string, string>; locale: string }, sourceLocale = "en"): Concern | null {
  if (entry.kind === "local") return null;
  const source = entry.source;
  const instructions = voice.instructions ?? "";
  const address = voice.locale.startsWith("de") ? addressOf(instructions) : undefined;
  if (address === "Sie") {
    const word = /(?<!\p{L})(du|dich|dir|dei|dein(?:e[mnrs]?)?)(?!\p{L})/iu.exec(value)?.[1];
    if (word) return { code: "informal", detail: { word } };
  }
  if (address === "du") {
    // "Ihr habt" speaks to several friends; only "Ihr Korb" is formal.
    const word = /(?<!^|[.!?:„“"]\s?)\b(Sie|Ihnen|Ihre[mnrs]?|Ihr(?!\s+(?:seid|\p{Ll}+t)(?!\p{L})))\b/u.exec(value)?.[1] ?? /\b(\p{Lu}\p{L}+en Sie|Ihnen|Ihre|Ihr(?!\s+(?:seid|\p{Ll}+t)(?!\p{L})))\b/u.exec(value)?.[1];
    if (word) return { code: "formal", detail: { word } };
  }
  // A voice in the language of the source, such as British English, may well leave a text as it is.
  if (value === source && voice.locale.split("-")[0] !== sourceLocale.split("-")[0] && source.replace(valueIn, " ").trim().split(/\s+/).filter(word => /\p{L}{3}/u.test(word)).length >= 2) return { code: "english", detail: {} };
  for (const [term, target] of Object.entries(voice.glossary ?? {})) {
    if (!new RegExp(`(?<!\\p{L})${escape(term)}(?!\\p{L})`, "iu").test(source)) continue;
    if (!usesWord(value, target)) return { code: "glossary", detail: { term, target } };
  }
  const word = source.trim().toLowerCase();
  if ((twoMeanings as readonly string[]).includes(word)) return { code: "ambiguous", detail: { word: source.trim() } };
  const [before, after] = [plain(entry.kind, source).length, plain(entry.kind, value).length];
  const tight = ["action", "secondary", "nav", "label"].includes(roleOf(key, source));
  if (tight && before <= 24 && after > before * 2 && after - before > 10) return { code: "long", detail: {} };
  return null;
}

/** The forms of a message that is one plural and nothing else, so that people can edit them one by one. */
export function splitPlural(value: string): { arg: string; forms: Record<string, string> } | null {
  let nodes: IcuNode[];
  try { nodes = parseIcu(value, { requiresOtherClause: false, captureLocation: true }); } catch { return null; }
  const node = nodes[0];
  if (nodes.length !== 1 || node?.type !== IcuType.plural || node.pluralType !== "cardinal") return null;
  const forms: Record<string, string> = {};
  for (const [form, option] of Object.entries(node.options)) {
    if (option.value.some(part => part.type === IcuType.plural || part.type === IcuType.select) || !option.location) return null;
    forms[form] = value.slice(option.location.start.offset + 1, option.location.end.offset - 1);
  }
  return { arg: node.value, forms };
}

export const joinPlural = (arg: string, forms: Record<string, string>) =>
  `{${arg}, plural, ${Object.entries(forms).map(([form, text]) => `${form} {${text}}`).join(" ")}}`;

/** Replaces the first [times] places where [sample] stands on its own. */
function put(text: string, sample: string, token: string, times: number): string {
  let left = times;
  return text.replace(alone(sample), found => (left-- > 0 ? token : found));
}
const amountOf = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * People type what they see: "Noch 12,50 €", not "Noch {{ amount }}". Puts the placeholders where their samples were
 * typed, as often as the source or [before], the text so far, has them.
 */
export function withValues(source: string, typed: string, before = "", locale = "de", sourceLocale = locale): string {
  let text = typed;
  // People also copy the source. Recognise its examples as well, longest first so "12" cannot eat "12,50 €".
  const samples = [...templateSamples(source, locale)];
  if (sourceLocale !== locale) samples.push(...templateSamples(source, sourceLocale));
  for (const [name, sample] of samples.sort((a, b) => b[1].length - a[1].length)) {
    const token = new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`, "g");
    text = put(text, sample, `{{ ${name} }}`, Math.max(1, amountOf(source, token), amountOf(before, token)) - amountOf(text, token));
  }
  return text;
}

const numbers: Record<string, string[]> = { zero: ["0"], one: ["1"], two: ["2"], few: ["3", "4"], many: ["5", "6", "7"], other: ["3", "4", "5", "6"] };
const argIn = /\{(\w+)\}/g;
/** What one form of a plural is shown with: a number for `#` that belongs to this form, and samples for the other values. */
function formSamples(form: string, forms: readonly string[], source: string, locale: string) {
  const texts = splitPlural(source)?.forms ?? {}, own = texts[form] ?? texts.other ?? "";
  const all = Object.values(texts).join(" "), fixed = own.replace(argIn, " ");
  const fits = form.startsWith("=") ? [form.slice(1)] : form === "other" && forms.includes("few") ? [1.5, 2.5].map(n => n.toLocaleString(locale)) : numbers[form] ?? ["3"];
  return { own, number: fits.find(number => !standsIn(fixed, number)) ?? fits[0]!, values: samplesFor([...all.matchAll(argIn)].map(match => match[1]!), locale, fixed) };
}

/** One form of a plural as it is shown and typed. */
export function formPieces(form: string, forms: readonly string[], source: string, value: string, locale = "de"): Piece[] {
  const { number, values } = formSamples(form, forms, source, locale);
  return value.split(/(#|\{\w+\})/).filter(Boolean).map(part => {
    const name = part === "#" ? part : part.slice(1, -1), sample = part === "#" ? number : values.get(name);
    return sample && (part === "#" || part.startsWith("{")) ? { text: sample, name } : { text: part };
  });
}

/** The way back from what was typed into one form of a plural. */
export function withFormValues(form: string, forms: readonly string[], source: string, typed: string, before = "", locale = "de"): string {
  const { own, number, values } = formSamples(form, forms, source, locale);
  let text = typed;
  const tokens: [string, string][] = [...[...values].map(([name, value]): [string, string] => [`{${name}}`, value]), ["#", number]];
  for (const [token, sample] of tokens) {
    const amount = (where: string) => where.split(token).length - 1;
    text = put(text, sample, token, Math.max(amount(own), amount(before)) - amount(text));
  }
  return text;
}

/** The forms a translation needs: the source's exact numbers, then what the language's grammar asks for. */
export function pluralForms(source: string, locale: string): string[] {
  const exact = Object.keys(splitPlural(source)?.forms ?? {}).filter(form => form.startsWith("="));
  let grammar: string[] = ["one", "other"];
  try { grammar = new Intl.PluralRules(locale).resolvedOptions().pluralCategories; } catch {}
  const order = ["zero", "one", "two", "few", "many", "other"];
  return [...exact, ...grammar.sort((a, b) => order.indexOf(a) - order.indexOf(b))];
}

/**
 * Texts that show a voice well: sentences, texts that speak to somebody and texts with glossary terms, from all over the
 * app and no two that begin alike. Those with a term from [fresh] come first. [skip] turns the page.
 */
export function sampleKeys(sourceOf: (key: string) => string, keys: string[], glossary: Record<string, string>, skip: number, size: number, fresh: string[] = []): string[] {
  const parts = partsOf(keys);
  const terms = Object.keys(glossary).map(term => term.toLowerCase()), first = fresh.map(term => term.toLowerCase());
  const score = (key: string) => {
    const source = sourceOf(key).toLowerCase(), words = source.split(/\s+/).length;
    return (words >= 4 ? 2 : 0) + Math.min(words, 12) / 12 + (/\b(you|your|yours)\b/.test(source) ? 2 : 0) + (terms.some(term => source.includes(term)) ? 4 : 0) + (first.some(term => source.includes(term)) ? 6 : 0);
  };
  const left = keys.map(key => ({ key, score: score(key), start: sourceOf(key).toLowerCase().split(/\s+/).slice(0, 2).join(" ") })).sort((a, b) => b.score - a.score);
  const ranked: string[] = [], starts = new Map<string, number>(), taken = new Map<string, number>();
  const pages = Math.max(1, Math.ceil(keys.length / size)), wanted = ((skip % pages) + 1) * size;
  while (left.length && ranked.length < wanted) {
    let best = 0, most = -Infinity;
    for (const [i, item] of left.entries()) {
      const worth = item.score - 3 * (starts.get(item.start) ?? 0) - (taken.get(parts.get(item.key)!) ?? 0);
      if (worth > most) { best = i; most = worth; }
    }
    const [item] = left.splice(best, 1);
    ranked.push(item!.key);
    starts.set(item!.start, (starts.get(item!.start) ?? 0) + 1);
    taken.set(parts.get(item!.key)!, (taken.get(parts.get(item!.key)!) ?? 0) + 1);
  }
  return ranked.slice((skip % pages) * size);
}
