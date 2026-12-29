import { compatibleIcu, type IcuEntry } from "./icu.js";

export type Messages = Record<string, string>;
export type Entry = { kind: "local" } | (({ kind: "text" | "template"; source: string } | IcuEntry) & { context?: string });
export type Catalog = { v: 1; sourceLocale: string; entries: Record<string, Entry> };
export type Bundle = { v: 1; catalog: string; locale: string; messages: Messages };
export type Release = { v: 1; catalog: string; bundles: Record<string, string> };
/** The published translations for a build to ship, by locale. */
export type Snapshot = { v: 1; catalog: string; bundles: Record<string, Bundle> };

export function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export const digest = /^[a-f0-9]{64}$/;
export const slug = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const reserved = new Set(["__proto__", "constructor", "prototype"]);
export function safePart(key: string): boolean {
  return /^[A-Za-z0-9_$-]+$/.test(key) && !reserved.has(key);
}

export function localeTag(value: string): string {
  const locale = Intl.getCanonicalLocales(value)[0];
  if (!locale) throw new RangeError("Use a valid BCP 47 locale tag");
  const base = new Intl.Locale(locale).baseName;
  if (locale !== base && !/^-x(?:-[A-Za-z0-9]{1,8})+$/.test(locale.slice(base.length))) {
    throw new RangeError("Use a base BCP 47 locale tag or private-use -x- dialect tag");
  }
  return locale;
}

export function placeholders(value: string): string[] {
  return [...new Set(Array.from(value.matchAll(/\{\{\s*(\w+)\s*\}\}/g), match => match[1]!))].sort();
}

// With the Unicode flag a valid surrogate pair is a single code point.
export const wellFormed = (value: string) => !/[\uD800-\uDFFF]/u.test(value);

export function compatible(entry: Entry, value: unknown): value is string {
  if (entry.kind === "local" || typeof value !== "string" || !value.length || !wellFormed(value)) return false;
  if (entry.kind === "icu") return compatibleIcu(entry, value);
  if (entry.kind === "text") return !placeholders(value).length;
  const candidate = placeholders(value);
  return !/[{}]/.test(value.replace(/\{\{\s*\w+\s*\}\}/g, "")) &&
    placeholders(entry.source).join(",") === candidate.join(",");
}

// RFC 8785 canonical JSON for the protocol's numbers, strings, arrays and plain objects.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (record(value)) return "{" + Object.keys(value).sort()
    .map(key => canonical(key) + ":" + canonical(value[key])).join(",") + "}";
  if (value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value) ||
      typeof value === "string" && wellFormed(value)) return JSON.stringify(value);
  throw new TypeError("Expected JSON without unpaired surrogates");
}
