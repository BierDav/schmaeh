import { resolveRichTemplate, resolveTemplate, template } from "@solid-primitives/i18n";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { createClient, overlayDictionary } from "../../packages/client/src/index";
import { channel, project, sourceLocale } from "./catalog";
import english from "./en.json";

declare const __SCHMAEH_CATALOG__: string;
export const buildCatalog = __SCHMAEH_CATALOG__;
const defaultLanguages: Record<string, string> = {
  en: "English",
  "de-AT": "Deutsch (Österreich)",
};
type Key = keyof typeof english;
export type Message = [key: Key, args?: Record<string, string | number>];

const preference = "schmaeh.uiLocale";
const writes = { ownedWrite: true };
const [dictionary, setDictionary] = createSignal(english, writes);
const [locale, setSelectedLocale] = createSignal<string>(sourceLocale, writes);
const [languages, setLanguages] = createSignal<Record<string, string>>(defaultLanguages, writes);
export { locale, languages };

const storage = (() => {
  try { return window.localStorage; } catch { return undefined; }
})();
const client = createClient({ baseUrl: window.location.origin, project, channel, catalog: buildCatalog, storage });
let request: AbortController | undefined;

export function t(key: Key, args: Record<string, string | number> = {}) {
  return resolveTemplate(template<typeof args>(dictionary()[key]), args);
}

export function tx(key: Key, args: Record<string, JSX.Element>) {
  return resolveRichTemplate(template<typeof args>(dictionary()[key]), args);
}

export async function refreshUiLanguages() {
  try {
    const res = await fetch(`/v1/projects/${encodeURIComponent(project)}/locales`);
    if (!res.ok) return;
    const data = await res.json() as { locales?: { locale: string; name: string }[] };
    const merged: Record<string, string> = { ...defaultLanguages };
    for (const item of data.locales ?? []) {
      if (item.locale && item.name) merged[item.locale] = item.name;
    }
    setLanguages(merged);
  } catch { /* Ignore if offline or unconfigured. */ }
}

export async function setLocale(value: string) {
  if (!value) return;
  request?.abort();
  setSelectedLocale(value);
  setDictionary(english);
  document.documentElement.lang = sourceLocale;
  try { storage?.setItem(preference, value); } catch { /* Storage is optional. */ }
  if (value === sourceLocale) return;

  const active = new AbortController();
  request = active;
  try {
    const layers = await client.loadLayers(value, { signal: active.signal });
    if (active.signal.aborted || !layers.some(layer => Object.keys(layer.messages).length)) return;
    setDictionary(overlayDictionary(english, layers));
    document.documentElement.lang = value;
  } catch { /* The bundled dictionary covers unavailable translations. */ }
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
