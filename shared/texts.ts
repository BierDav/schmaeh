/**
 * What Schmäh knows about a text without asking anyone: which part of the app it belongs to, what it
 * probably is (a title, a button, an error), how it reads with real values in it, and what looks odd
 * about a translation. Used by the server, which stores the oddities, and by the UI, which shows them.
 */
import { IcuType, parseIcu, type IcuNode } from "../packages/client/src/icu";
import type { Entry } from "../packages/client/src/protocol";

export type Origin = "ai" | "human" | "cli";

/** Why a person should look at a translation. */
export type ConcernCode = "formal" | "glossary" | "long" | "english" | "ambiguous" | "replaced";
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
  (unseen(text) && text.concern !== null) || (text.value === null && text.rejected !== null);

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

const samples: [RegExp, string][] = [
  [/count|number|attempts|tries|total|size|amount.*of/i, "3"],
  [/price|amount|cost|sum/i, "12,50 €"],
  [/time|from|start/i, "9:00"], [/^to$|until|end/i, "13:00"],
  [/date/i, "12. Mai"], [/day/i, "Freitag"], [/hours/i, "4"], [/height/i, "1.830"], [/distance|km/i, "12"], [/days/i, "3"],
  [/email|mail/i, "anna@example.com"], [/village|city|place|region|summit/i, "Retz"], [/farm|company|host$/i, "Hof Huber"],
  [/product|item/i, "Marillen"], [/query|search/i, "Marille"], [/allergens/i, "Milch"], [/film|movie/i, "Der dritte Mann"],
  [/language|locale/i, "Deutsch"], [/project|repo/i, "Hofladen"], [/user|name|person|author|mechanic|friend/i, "Anna"],
];

/** A believable value for a placeholder, so people see a sentence instead of `{{ count }}`. */
export const sampleValue = (name: string) => samples.find(([pattern]) => pattern.test(name))?.[1] ?? name;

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
  return value.split(/(\{\{\s*\w+\s*\}\})/).filter(Boolean).map(part => {
    const name = /^\{\{\s*(\w+)\s*\}\}$/.exec(part)?.[1];
    return name ? { text: sampleValue(name), name } : { text: part };
  });
}

export const plain = (kind: Text["kind"], value: string, count = 3) => readable(kind, value, count).map(piece => piece.text).join("");

/** Which counts are worth showing for a plural: one and several, and none when the app treats it specially. */
export function pluralCounts(source: string): number[] {
  if (!/, plural,/.test(source)) return [];
  return [...(/=0\s*\{/.test(source) ? [0] : []), 1, 3];
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
    best = Math.max(best, (hits / Math.max(words.length, present.size)) * 0.75);
  }
  return best;
}

/** English interface words that are two different words in most other languages, such as "Book" or "Open". */
const twoMeanings = new Set(("book call check clear close contact copy date display drop exit file follow free left light like match open order play post " +
  "record report return right save set share sort sound terms track type view vote").split(" "));

/**
 * What looks odd about a translation AI wrote. Cheap checks for the ways models go wrong in interface texts; only the
 * first finding counts, because one reason is enough to look.
 */
export function concernAbout(key: string, entry: Entry, value: string, voice: { instructions?: string; glossary?: Record<string, string>; locale: string }): Concern | null {
  if (entry.kind === "local") return null;
  const source = entry.source;
  const instructions = voice.instructions ?? "";
  if (voice.locale.startsWith("de") && /\b(du|informal|duzen)\b/i.test(instructions)) {
    const word = /(?<!^|[.!?:„“"]\s?)\b(Sie|Ihnen|Ihre[mnrs]?|Ihr)\b/u.exec(value)?.[1] ?? /\b(\p{Lu}\p{L}+en Sie|Ihnen|Ihre?)\b/u.exec(value)?.[1];
    if (word) return { code: "formal", detail: { word } };
  }
  if (value === source && source.trim().split(/\s+/).filter(word => /\p{L}{3}/u.test(word)).length >= 2) return { code: "english", detail: {} };
  for (const [term, target] of Object.entries(voice.glossary ?? {})) {
    if (!new RegExp(`(?<!\\p{L})${escape(term)}(?!\\p{L})`, "iu").test(source)) continue;
    // Endings change with grammar ("Kiste", "Kisten"), so the stem is enough.
    const stem = target.toLowerCase().slice(0, Math.max(3, target.length - 2));
    if (!value.toLowerCase().includes(stem)) return { code: "glossary", detail: { term, target } };
  }
  const word = source.trim().toLowerCase();
  if (twoMeanings.has(word)) return { code: "ambiguous", detail: { word: source.trim() } };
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

/**
 * People type what they see: "Noch 12,50 €", not "Noch {{ amount }}". Puts the placeholder where its sample value was
 * typed, as long as the placeholder is not in the text yet.
 */
export function withValues(kind: Text["kind"], source: string, typed: string): string {
  const put = (text: string, sample: string, token: string) => {
    const found = new RegExp(`(?<![\\p{L}\\p{N}])${escape(sample)}(?![\\p{L}\\p{N}])`, "u").exec(text);
    return found ? text.slice(0, found.index) + token + text.slice(found.index + sample.length) : text;
  };
  if (kind === "template") {
    const names = [...new Set([...source.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(match => match[1]!))];
    return names.reduce((text, name) => (new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(text) ? text : put(text, sampleValue(name), `{{ ${name} }}`)), typed);
  }
  if (kind !== "icu") return typed;
  const from = splitPlural(source)?.forms, to = splitPlural(typed);
  if (!from || !to) return typed;
  let changed = false;
  for (const [form, text] of Object.entries(to.forms)) {
    if (text.includes("#") || !(from[form] ?? from.other ?? "").includes("#")) continue;
    const next = put(text, form === "one" ? "1" : "3", "#");
    if (next !== text) { to.forms[form] = next; changed = true; }
  }
  return changed ? joinPlural(to.arg, to.forms) : typed;
}

/** The forms a translation needs: the source's exact numbers, then what the language's grammar asks for. */
export function pluralForms(source: string, locale: string): string[] {
  const exact = Object.keys(splitPlural(source)?.forms ?? {}).filter(form => form.startsWith("="));
  let grammar: string[] = ["one", "other"];
  try { grammar = new Intl.PluralRules(locale).resolvedOptions().pluralCategories; } catch {}
  const order = ["zero", "one", "two", "few", "many", "other"];
  return [...exact, ...grammar.sort((a, b) => order.indexOf(a) - order.indexOf(b))];
}
