import notes from "./en.context.json" with { type: "json" };
import { placeholders, type Catalog } from "../../packages/client/src/protocol.js";

export const project = "schmaeh";
export const channel = "stable";
export const sourceLocale = "en";

export function createCatalog(source: Record<string, string>, usage: Record<string, string> = notes): Catalog {
  const entries: Catalog["entries"] = {};
  for (const [key, value] of Object.entries(source)) {
    const context = Object.hasOwn(usage, key) && usage[key];
    entries[key] = { kind: placeholders(value).length ? "template" : "text", source: value, ...(context && { context }) };
  }
  return { v: 1, sourceLocale, entries };
}
