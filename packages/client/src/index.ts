import { localizedFunction, type FunctionBinding } from "./icu.js";
import { canonical, compatible, digest, localeTag, placeholders, record, safePart, slug, type Bundle, type Entry, type Messages } from "./protocol.js";

export type { FunctionBinding, IcuArgument, IcuEntry } from "./icu.js";
export type { Bundle, Catalog, Entry, Messages, Release } from "./protocol.js";

export type LocaleLayer = { locale: string; messages: Messages };

export type ClientOptions = {
  baseUrl: string;
  project: string;
  channel: string;
  catalog: string;
  fetch?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem">;
};

export function createClient(options: ClientOptions) {
  if (!slug.test(options.project) || !slug.test(options.channel) || !digest.test(options.catalog)) {
    throw new TypeError("Invalid project, channel or catalog");
  }
  const root = new URL(options.baseUrl);
  if (!["http:", "https:"].includes(root.protocol) || root.username || root.password || root.search || root.hash) {
    throw new TypeError("Expected an HTTP(S) base URL without credentials, query or fragment");
  }
  root.pathname = root.pathname.replace(/\/$/, "") + `/v1/projects/${options.project}/channels/${options.channel}/catalogs/${options.catalog}/`;
  const memory = new Map<string, Messages>();
  const fetcher = options.fetch ?? globalThis.fetch;

  function acceptBundle(bundle: unknown, locale: string): Bundle {
    if (!record(bundle) || bundle.v !== 1 || bundle.catalog !== options.catalog || bundle.locale !== locale ||
        !record(bundle.messages) || Object.entries(bundle.messages).some(([key, value]) =>
          !key.split(".").every(safePart) || typeof value !== "string")) throw new Error("Invalid Schmaeh bundle");
    return { v: 1, catalog: options.catalog, locale, messages: bundle.messages as Messages };
  }

  async function checkedBundle(value: unknown, locale: string, revision: string): Promise<Bundle> {
    const bundle = acceptBundle(value, locale);
    const bytes = new TextEncoder().encode(canonical(bundle));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("") !== revision) {
      throw new Error("Bundle digest mismatch");
    }
    return bundle;
  }

  // "#" cannot occur in a locale tag, so this never collides with a bundle's `schmaeh:${root}:${locale}` key.
  const localesKey = `schmaeh:${root.href}#locales`;

  /** Locales with a well-formed bundle pointer, sorted. */
  function publishedLocales(bundles: Record<string, unknown>): string[] {
    return Object.keys(bundles).filter(locale => {
      const revision = bundles[locale];
      return typeof revision === "string" && digest.test(revision);
    }).sort();
  }

  async function loadRelease(signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
    let bundles: Record<string, unknown> | undefined;
    try {
      const response = await fetcher(new URL("release.json", root), { signal, credentials: "omit" });
      if (response.status === 404) {
        bundles = {};
      } else if (response.ok) {
        const pointer: unknown = await response.json();
        if (record(pointer) && pointer.v === 1 && pointer.catalog === options.catalog && record(pointer.bundles)) {
          bundles = pointer.bundles;
        }
      }
    } catch { /* Fall back to validated cached bundles. */ }
    if (bundles) {
      try { options.storage?.setItem(localesKey, JSON.stringify(publishedLocales(bundles))); } catch { /* Storage is optional. */ }
    }
    return bundles;
  }

  async function loadLocale(locale: string, release: Record<string, unknown> | undefined, signal: AbortSignal): Promise<Messages> {
    const storageKey = `schmaeh:${root.href}:${locale}`;
    if (release && !Object.hasOwn(release, locale)) {
      memory.delete(locale);
      try { options.storage?.setItem(storageKey, ""); } catch { /* Storage is optional. */ }
      return {};
    }
    const revision = release?.[locale];
    if (typeof revision === "string" && digest.test(revision)) {
      try {
        const response = await fetcher(new URL(`locales/${locale}/${revision}.json`, root), { signal, credentials: "omit" });
        if (!response.ok) throw new Error("Bundle unavailable");
        const bundle = await checkedBundle(await response.json(), locale, revision);
        signal.throwIfAborted();
        memory.set(locale, bundle.messages);
        try { options.storage?.setItem(storageKey, JSON.stringify({ revision, bundle })); } catch { /* Storage is optional. */ }
        return bundle.messages;
      } catch { /* Fall back to a validated cached bundle. */ }
    }
    if (memory.has(locale)) return memory.get(locale)!;
    try {
      const cached = options.storage?.getItem(storageKey);
      if (!cached) return {};
      const envelope: unknown = JSON.parse(cached);
      if (!record(envelope) || typeof envelope.revision !== "string" || !digest.test(envelope.revision)) return {};
      return (await checkedBundle(envelope.bundle, locale, envelope.revision)).messages;
    } catch {
      return {};
    }
  }

  async function loadLayers(locale: string, { signal }: { signal?: AbortSignal } = {}): Promise<LocaleLayer[]> {
    const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000);
    // RFC 4647 lookup for the base locale, plus optional private-use -x- dialect tag on top.
    const canonical = Intl.getCanonicalLocales(locale)[0];
    if (!canonical) throw new RangeError("Use a valid BCP 47 locale tag");
    const baseName = new Intl.Locale(canonical).baseName;
    const parts = baseName.split("-");
    const chain: string[] = [];
    while (parts.length) {
      chain.unshift(localeTag(parts.join("-")));
      parts.pop();
    }
    const privateMatch = /-x(?:-[A-Za-z0-9]{1,8})+$/.exec(canonical);
    if (privateMatch) chain.push(localeTag(baseName + privateMatch[0]));
    const release = await loadRelease(active);
    signal?.throwIfAborted();
    const layers = await Promise.all(chain.map(async tag => ({ locale: tag, messages: await loadLocale(tag, release, active) })));
    signal?.throwIfAborted();
    return layers;
  }

  /**
   * Locales that have a published bundle for this catalog, sorted. Empty when nothing is published
   * (404); offline, the list from the last release seen by this storage, or empty.
   */
  async function availableLocales({ signal }: { signal?: AbortSignal } = {}): Promise<string[]> {
    const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000);
    const release = await loadRelease(active);
    signal?.throwIfAborted();
    if (release) return publishedLocales(release);
    try {
      const cached: unknown = JSON.parse(options.storage?.getItem(localesKey) || "[]");
      if (Array.isArray(cached) && cached.every(locale => typeof locale === "string")) return cached as string[];
    } catch { /* Storage is optional. */ }
    return [];
  }

  return {
    loadLayers,
    availableLocales,
    async load(locale: string, options?: { signal?: AbortSignal }): Promise<Messages> {
      const layers = await loadLayers(locale, options);
      return Object.assign(Object.create(null) as Messages, ...layers.map(layer => layer.messages));
    },
  };
}

/**
 * Overlay data onto a nested @solid-primitives/i18n dictionary. Feed the result back through
 * flatten() and the existing t/tx; source functions and the dictionary's TS type are retained.
 */
export function overlayDictionary<T extends object>(
  source: T,
  translations: Messages | readonly LocaleLayer[],
  options: { functions?: Record<string, Entry | FunctionBinding>; locale?: string } = {},
): T {
  const layers = Array.isArray(translations)
    ? [...translations].reverse() as LocaleLayer[]
    : [{ locale: options.locale, messages: translations as Messages }];
  function apply(node: unknown, path: string): unknown {
    const binding = options.functions && Object.hasOwn(options.functions, path) ? options.functions[path] : undefined;
    for (const { locale, messages } of layers) {
      if (!Object.hasOwn(messages, path)) continue;
      const candidate = messages[path]!;
      if (typeof node === "string") {
        const entry: Entry = { kind: placeholders(node).length ? "template" : "text", source: node };
        if (compatible(entry, candidate)) return candidate;
      } else if (typeof node === "function" && locale && binding && ("entry" in binding || binding.kind === "icu")) {
        const translated = localizedFunction(binding, candidate, locale, node as (...args: unknown[]) => unknown);
        if (translated) return translated;
      }
    }
    if (!record(node)) return node;
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [
      key, apply(child, path ? `${path}.${key}` : key),
    ]));
  }
  return apply(source, "") as T;
}
