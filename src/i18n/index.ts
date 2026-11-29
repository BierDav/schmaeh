import { resolveRichTemplate, resolveTemplate, template } from "@solid-primitives/i18n";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { createClient, overlayDictionary } from "../../packages/client/src/index";
import { channel, project, sourceLocale } from "./catalog";
import english from "./en.json";

declare const __SCHMAEH_CATALOG__: string;
export const buildCatalog = __SCHMAEH_CATALOG__;
export const languages = { en: "English", "de-AT": "Deutsch (Österreich)" } as const;
type Language = keyof typeof languages;
type Key = keyof typeof english;
export type Message = [key: Key, args?: Record<string, string | number>];

const preference = "schmaeh.uiLocale";
const writes = { ownedWrite: true };
const [dictionary, setDictionary] = createSignal(english, writes);
const [locale, setSelectedLocale] = createSignal<Language>(sourceLocale, writes);
export { locale };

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

export async function setLocale(value: string) {
  if (!Object.hasOwn(languages, value)) return;
  const selected = value as Language;
  request?.abort();
  setSelectedLocale(selected);
  setDictionary(english);
  document.documentElement.lang = sourceLocale;
  try { storage?.setItem(preference, selected); } catch { /* Storage is optional. */ }
  if (selected === sourceLocale) return;

  const active = new AbortController();
  request = active;
  try {
    const layers = await client.loadLayers(selected, { signal: active.signal });
    if (active.signal.aborted || !layers.some(layer => Object.keys(layer.messages).length)) return;
    setDictionary(overlayDictionary(english, layers));
    document.documentElement.lang = selected;
  } catch { /* The bundled dictionary covers unavailable translations. */ }
  finally { if (request === active) request = undefined; }
}

export function initLocale() {
  try {
    const saved = storage?.getItem(preference);
    if (saved && Object.hasOwn(languages, saved)) return setLocale(saved);
  } catch { /* Storage is optional. */ }
  return setLocale(navigator.language.toLowerCase().split("-")[0] === "de" ? "de-AT" : sourceLocale);
}
