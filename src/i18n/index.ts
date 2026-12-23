import { resolveRichTemplate, resolveTemplate, template } from "@solid-primitives/i18n";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { createClient, overlayDictionary } from "../../packages/client/src/index";
import { channel, project, sourceLocale } from "./catalog";
import { callAction } from "../live";
import english from "./en.json";

declare const __SCHMAEH_CATALOG__: string;
// Only the build knows it; unit tests run without one.
export const buildCatalog = typeof __SCHMAEH_CATALOG__ === "string" ? __SCHMAEH_CATALOG__ : "0".repeat(64);
const defaultLanguages: Record<string, string> = {
  en: "English",
  "de-AT": "Deutsch (Österreich)",
};
export type Key = keyof typeof english;

const preference = "schmaeh.uiLocale";
const writes = { ownedWrite: true };
const [dictionary, setDictionary] = createSignal(english, writes);
const [locale, setSelectedLocale] = createSignal<string>(sourceLocale, writes);
const [languages, setLanguages] = createSignal<Record<string, string>>(defaultLanguages, writes);
/** The language the texts are really in, which stays English while there are none in the chosen one. */
const [spoken, setSpoken] = createSignal<string>(sourceLocale, writes);
export { locale, languages, spoken };

const storage = (() => {
  try { return globalThis.localStorage; } catch { return undefined; }
})();
const client = createClient({ baseUrl: globalThis.location?.origin ?? "http://localhost", project, channel, catalog: buildCatalog, storage });
let request: AbortController | undefined;

export function t(key: Key, args: Record<string, string | number> = {}) {
  return resolveTemplate(template<typeof args>(dictionary()[key]), args);
}

export function tx(key: Key, args: Record<string, JSX.Element>) {
  return resolveRichTemplate(template<typeof args>(dictionary()[key]), args);
}

export async function refreshUiLanguages() {
  try {
    const data: { locales?: { locale: string; name: string }[] } = await callAction("delivery.languages", { project });
    const merged: Record<string, string> = { ...defaultLanguages };
    for (const item of data.locales ?? []) {
      if (item.locale && item.name) merged[item.locale] = item.name;
    }
    setLanguages(merged);
  } catch { /* Ignore if offline or unconfigured. */ }
}

/** Switches the interface. Returns false when there are no texts in that language, so it stays in English. */
export async function setLocale(value: string): Promise<boolean> {
  if (!value) return false;
  request?.abort();
  setSelectedLocale(value);
  setDictionary(english);
  setSpoken(sourceLocale);
  document.documentElement.lang = sourceLocale;
  try { storage?.setItem(preference, value); } catch { /* Storage is optional. */ }
  if (value === sourceLocale) return true;

  const active = new AbortController();
  request = active;
  try {
    const layers = await client.loadLayers(value, { signal: active.signal });
    if (active.signal.aborted) return true;
    if (!layers.some(layer => Object.keys(layer.messages).length)) return false;
    setDictionary(overlayDictionary(english, layers));
    document.documentElement.lang = value;
    setSpoken(value);
    return true;
  } catch { return active.signal.aborted; /* The bundled dictionary covers unavailable translations. */ }
  finally { if (request === active) request = undefined; }
}

export async function initLocale() {
  await refreshUiLanguages();
  try {
    const saved = storage?.getItem(preference);
    if (saved) return setLocale(saved);
  } catch { /* Storage is optional. */ }
  return setLocale(navigator.language.toLowerCase().split("-")[0] === "de" ? "de-AT" : sourceLocale);
}

/** How to write dates and times: as in this person's country when it speaks the interface language. */
export function region(): string {
  const own = globalThis.navigator?.languages?.find(tag => tag.split("-")[0] === spoken().split("-")[0]);
  return own ?? spoken();
}

/** A language's name in the interface language, e.g. "English" for en. */
export function languageName(tag: string): string {
  if (!tag) return "";
  try { return new Intl.DisplayNames([spoken()], { type: "language" }).of(tag.replace(/-x-.*$/, "")) ?? tag; } catch { return tag; }
}
