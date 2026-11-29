import { placeholders, type Catalog } from "../../packages/client/src/protocol.js";

export const project = "schmaeh";
export const channel = "stable";
export const sourceLocale = "en";

export function createCatalog(source: Record<string, string>): Catalog {
  const entries: Catalog["entries"] = {};
  for (const [key, value] of Object.entries(source)) {
    entries[key] = { kind: placeholders(value).length ? "template" : "text", source: value };
  }
  return { v: 1, sourceLocale, entries };
}
