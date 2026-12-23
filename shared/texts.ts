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

const samples: [words: string, sample: string][] = [
  ["days", "3"], ["price|amount|cost|sum|fee|deposit", "12,50 €"], ["count|number|attempts?|tries|total|size|quantity|items|n", "3"],
  ["hours", "4"], ["minutes", "20"], ["height|altitude", "1.830"], ["distance|km", "12"], ["date", "12. Mai"], ["day|weekday", "Freitag"],
  ["time|from|start|opens", "9:00"], ["to|until|end|closes", "13:00"], ["e?mail", "anna@example.com"], ["summit|mountain|peak|hut", "Schneeberg"], ["region", "Waldviertel"],
  ["village|city|town|place", "Retz"], ["farm|company|shop|host", "Hof Huber"], ["product|item", "Honig"], ["query|search|term", "Marille"], ["allergens", "Milch"],
  ["film|movie", "Der dritte Mann"], ["language|locale", "Deutsch"], ["project|app|repo|repository", "Hofladen"], ["user|username|name|person|author|mechanic|friend", "Anna"],
];

/** A believable value for a placeholder, so people see a sentence instead of `{{ count }}`. */
export function sampleValue(name: string): string {
  // Whole words: a "summit" is no "sum".
  const words = keyWords(name).join(" ");
  return samples.find(([pattern]) => new RegExp(`\\b(${pattern})\\b`).test(words))?.[1] ?? (words || name);
}

const instead: Record<string, string[]> = { "3": ["4", "5", "6", "7"], "12,50 €": ["8,90 €", "3,20 €"], "12": ["14", "16"], "4": ["5", "6"], Anna: ["Toni", "Mizzi"] };
/**
 * A sample for each value of one text. No two are the same and none is already part of [fixed], what the text says
 * itself, so that a typed sample can be told apart from the rest.
 */
function samplesFor(names: string[], fixed = ""): Map<string, string> {
  const result = new Map<string, string>();
  for (const name of [...new Set(names)].sort()) {
    const first = sampleValue(name), taken = [...result.values()];
    result.set(name, [first, ...(instead[first] ?? []), name].find(sample => !taken.includes(sample) && !standsIn(fixed, sample)) ?? name);
  }
  return result;
}
const valueIn = /\{\{\s*(\w+)\s*\}\}/g;
/** The sample for every value of a template. */
export const templateSamples = (source: string) => samplesFor([...source.matchAll(valueIn)].map(match => match[1]!), source.replace(valueIn, " "));

/** A stretch of readable text; `name` marks a value the app fills in. */
export type Piece = { text: string; name?: string };

function icuPieces(nodes: IcuNode[], count: number, arg?: string): Piece[] {
  return nodes.flatMap((node): Piece[] => {
    if (node.type === IcuType.literal) return [{ text: node.value }];
    if (node.type === IcuType.pound) return [{ text: String(count), name: arg }];
    if (node.type === IcuType.argument) return [{ text: sampleValue(node.value), name: node.value }];
    if (node.type === IcuType.plural || node.type === IcuType.select) {
      const options = node.options;
      const chosen = node.type === IcuType.select ? Object.values(options)[0]
        : options[`=${count}`] ?? (count === 1 ? options.one : undefined) ?? options.other;
      return chosen ? icuPieces(chosen.value, count, node.value) : [];
    }
    return [];
  });
}

/** How a text reads on the screen, with sample values. [count] chooses the plural. */
export function readable(kind: Text["kind"], value: string, count = 3): Piece[] {
  if (kind === "icu") {
    try { return icuPieces(parseIcu(value, { requiresOtherClause: false }), count); } catch { return [{ text: value }]; }
  }
  return fieldPieces(value, value);
}

/** A template as it is shown and typed: samples where the app fills values in. What the source does not know stays as it is. */
export function fieldPieces(source: string, value: string): Piece[] {
  const samples = templateSamples(source);
  return value.split(/(\{\{\s*\w+\s*\}\})/).filter(Boolean).map(part => {
    const name = /^\{\{\s*(\w+)\s*\}\}$/.exec(part)?.[1], sample = name && samples.get(name);
    return sample ? { text: sample, name } : { text: part };
  });
}

export const plain = (kind: Text["kind"], value: string, count = 3) => readable(kind, value, count).map(piece => piece.text).join("");

/** Which counts are worth showing for a plural: one and several, and none when the app treats it specially. */
export function pluralCounts(source: string): number[] {
  if (!/, plural,/.test(source)) return [];
  return [...(/=0\s*\{/.test(source) ? [0] : []), 1, 3];
}

/** Only letters and numbers, and "ü" like "ue", because not everybody has it on the keyboard. */
const letters = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * How well a stored text matches what somebody saw in an app, 0 to 1. What they saw has real values in it, so a
 * placeholder matches anything and a plural matches each of its forms.
 */
export function matchSeen(kind: Text["kind"], value: string, seen: string): number {
  const query = letters(seen);
  if (!query) return 0;
  const forms = kind === "icu" ? [0, 1, 3].map(count => readable(kind, value, count)) : [readable(kind, value)];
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

/** English interface words that are two different words in most other languages, with what each can mean. */
const twoMeanings: Record<string, [string, string]> = {
  book: ["reserve", "a book to read"], call: ["ring somebody", "a phone call"], check: ["look at it", "tick it"], clear: ["empty it", "easy to see"], close: ["shut it", "near"],
  contact: ["get in touch", "a person you know"], copy: ["make a copy", "a copy"], date: ["a day", "an evening with somebody"], display: ["show it", "a screen"], drop: ["let go of it", "a drop of water"],
  exit: ["leave", "the way out"], file: ["a document", "hand it in"], follow: ["get news from somebody", "come after"], free: ["costs nothing", "not taken"], left: ["still there", "not right"],
  light: ["bright", "not heavy"], like: ["enjoy", "similar to"], match: ["fit together", "a game"], open: ["not closed", "open it"], order: ["buy", "a sequence"], play: ["start it", "a game"],
  post: ["publish", "a letter"], record: ["make a recording", "an entry"], report: ["tell about a problem", "a summary"], return: ["go back", "give back"], right: ["correct", "not left"],
  save: ["keep it", "spend less"], set: ["choose it", "a group of things"], share: ["pass it on", "a part"], sort: ["put in order", "a kind"], sound: ["what you hear", "seem"],
  terms: ["conditions", "words"], track: ["follow where it is", "a song or a path"], type: ["a kind", "write on a keyboard"], view: ["look at it", "what you see"], vote: ["choose", "a voice in a poll"],
};
export const meaningsOf = (word: string): [string, string] | undefined => twoMeanings[word.trim().toLowerCase()];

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
export function concernAbout(key: string, entry: Entry, value: string, voice: { instructions?: string; glossary?: Record<string, string>; locale: string }): Concern | null {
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
  if (value === source && source.trim().split(/\s+/).filter(word => /\p{L}{3}/u.test(word)).length >= 2) return { code: "english", detail: {} };
  for (const [term, target] of Object.entries(voice.glossary ?? {})) {
    if (!new RegExp(`(?<!\\p{L})${escape(term)}(?!\\p{L})`, "iu").test(source)) continue;
    if (!usesWord(value, target)) return { code: "glossary", detail: { term, target } };
  }
  const word = source.trim().toLowerCase();
  if (Object.hasOwn(twoMeanings, word)) return { code: "ambiguous", detail: { word: source.trim() } };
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
export function withValues(source: string, typed: string, before = ""): string {
  let text = typed;
  // "12" must not take the beginning of "12,50 €".
  for (const [name, sample] of [...templateSamples(source)].sort((a, b) => b[1].length - a[1].length)) {
    const token = new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`, "g");
    text = put(text, sample, `{{ ${name} }}`, Math.max(1, amountOf(source, token), amountOf(before, token)) - amountOf(text, token));
  }
  return text;
}

const numbers: Record<string, string[]> = { zero: ["0"], one: ["1"], two: ["2"], few: ["3", "4"], many: ["5", "6", "7"], other: ["3", "4", "5", "6"] };
const argIn = /\{(\w+)\}/g;
/** What one form of a plural is shown with: a number for `#` that belongs to this form, and samples for the other values. */
function formSamples(form: string, forms: readonly string[], source: string) {
  const texts = splitPlural(source)?.forms ?? {}, own = texts[form] ?? texts.other ?? "";
  const all = Object.values(texts).join(" "), fixed = own.replace(argIn, " ");
  const fits = form.startsWith("=") ? [form.slice(1)] : form === "other" && forms.includes("few") ? ["1,5", "2,5"] : numbers[form] ?? ["3"];
  return { own, number: fits.find(number => !standsIn(fixed, number)) ?? fits[0]!, values: samplesFor([...all.matchAll(argIn)].map(match => match[1]!), fixed) };
}

/** One form of a plural as it is shown and typed. */
export function formPieces(form: string, forms: readonly string[], source: string, value: string): Piece[] {
  const { number, values } = formSamples(form, forms, source);
  return value.split(/(#|\{\w+\})/).filter(Boolean).map(part => {
    const name = part === "#" ? part : part.slice(1, -1), sample = part === "#" ? number : values.get(name);
    return sample && (part === "#" || part.startsWith("{")) ? { text: sample, name } : { text: part };
  });
}

/** The way back from what was typed into one form of a plural. */
export function withFormValues(form: string, forms: readonly string[], source: string, typed: string, before = ""): string {
  const { own, number, values } = formSamples(form, forms, source);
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
