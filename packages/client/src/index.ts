import { canonical, compatible, digest, localeTag, placeholders, record, safePart, slug, type Bundle, type Entry, type Messages } from "./protocol.js";

export type { Bundle, Catalog, Entry, Messages, Release } from "./protocol.js";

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

  async function loadRelease(signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
    try {
      const response = await fetcher(new URL("release.json", root), { signal, credentials: "omit" });
      if (response.status === 404) return {};
      if (!response.ok) return;
      const pointer: unknown = await response.json();
      if (record(pointer) && pointer.v === 1 && pointer.catalog === options.catalog && record(pointer.bundles)) {
        return pointer.bundles;
      }
    } catch { /* Fall back to validated cached bundles. */ }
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

  return {
    async load(locale: string, { signal }: { signal?: AbortSignal } = {}): Promise<Messages> {
      const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000);
      // RFC 4647 lookup for the base locale; extensions are never bundle addresses.
      const parts = new Intl.Locale(locale).baseName.split("-");
      const chain: string[] = [];
      while (parts.length) {
        chain.unshift(localeTag(parts.join("-")));
        parts.pop();
      }
      const release = await loadRelease(active);
      signal?.throwIfAborted();
      const layers = await Promise.all(chain.map(tag => loadLocale(tag, release, active)));
      signal?.throwIfAborted();
      return Object.assign(Object.create(null) as Messages, ...layers);
    },
  };
}

/**
 * Overlay data onto a nested @solid-primitives/i18n dictionary. Feed the result back through
 * flatten() and the existing t/tx; source functions and the dictionary's TS type are retained.
 */
export function overlayDictionary<T extends object>(source: T, messages: Messages): T {
  function apply(node: unknown, path: string): unknown {
    if (typeof node === "string" && Object.hasOwn(messages, path)) {
      const entry: Entry = { kind: placeholders(node).length ? "template" : "text", source: node };
      const candidate = messages[path];
      return compatible(entry, candidate) ? candidate : node;
    }
    if (!record(node)) return node;
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [
      key, apply(child, path ? `${path}.${key}` : key),
    ]));
  }
  return apply(source, "") as T;
}
