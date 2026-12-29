/** The address bar is the state: every screen, filter and text has an address that can be reloaded, shared and gone back to. */
import { createSignal } from "solid-js";

export type Route = { path: string; parts: string[]; query: URLSearchParams; hash: string };

const read = (): Route => {
  // Existing bookmarks and AI setup links used to point to a separate account page.
  if (location.pathname === "/account") history.replaceState(history.state, "", "/settings" + location.search + location.hash);
  return {
    path: location.pathname,
    parts: location.pathname.split("/").filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } }),
    query: new URLSearchParams(location.search),
    hash: location.hash,
  };
};

const [route, setRoute] = createSignal<Route>(read(), { ownedWrite: true });
export { route };

const LAST_PLACE = "schmaeh.lastPlace";

/** Where someone was in a language, so that coming back continues there. */
export function lastPlace(project: string, locale: string): string {
  try { return sessionStorage.getItem(`${LAST_PLACE} ${project} ${locale}`) ?? textsUrl(project, locale); } catch { return textsUrl(project, locale); }
}

export function go(to: string, options: { replace?: boolean } = {}) {
  const url = new URL(to, location.origin);
  if (url.pathname === location.pathname && url.search === location.search && url.hash === location.hash) return;
  const leavingSection = location.hash && !url.hash && !url.search;
  history[options.replace ? "replaceState" : "pushState"]({}, "", url.pathname + url.search + url.hash);
  const next = read();
  setRoute(next);
  if (!options.replace && (next.path !== lastPath || leavingSection)) scrollTo({ top: 0 });
  remember(next);
}

let lastPath = location.pathname;
function remember(next: Route) {
  lastPath = next.path;
  if (next.parts[0] !== "p" || next.parts.length !== 3) return;
  try { sessionStorage.setItem(`${LAST_PLACE} ${next.parts[1]} ${next.parts[2]}`, next.path + location.search); } catch {}
}

/** Changes some of the query and keeps the rest. */
export function withQuery(change: Record<string, string | undefined>): string {
  const query = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(change)) {
    if (value) query.set(key, value); else query.delete(key);
  }
  const text = query.toString();
  return location.pathname + (text ? `?${text}` : "");
}

const seg = encodeURIComponent;
export const projectUrl = (project: string) => `/p/${seg(project)}`;
export const settingsUrl = (project: string) => `/p/${seg(project)}/settings`;
/** The texts the app itself has, before any translation. */
export const sourceUrl = (project: string) => `/p/${seg(project)}/source`;
/** Choosing a preset, and with [use] trying it on the app. */
export const newLanguageUrl = (project: string, query: Record<string, string> = {}) => {
  const text = new URLSearchParams(query).toString();
  return `/p/${seg(project)}/new-language${text ? `?${text}` : ""}`;
};
export const textsUrl = (project: string, locale: string, query: Record<string, string> = {}) => {
  const text = new URLSearchParams(query).toString();
  return `/p/${seg(project)}/${seg(locale)}${text ? `?${text}` : ""}`;
};
export const voiceUrl = (project: string, locale: string) => `/p/${seg(project)}/${seg(locale)}/voice`;
export type RoundOf = "look" | "missing" | "unread" | "all";
export const roundUrl = (project: string, locale: string, of: RoundOf, text?: string) =>
  `/p/${seg(project)}/${seg(locale)}/round?of=${of}${text ? `&text=${seg(text)}` : ""}`;

/** Follows links inside the app without loading the page again. Returns the cleanup. */
export function startRouter(): () => void {
  remember(read());
  const onPop = () => { const next = read(); setRoute(next); lastPath = next.path; };
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link || link.target || link.hasAttribute("download") || link.origin !== location.origin || /^\/(api|v1)\//.test(link.pathname)) return;
    event.preventDefault();
    go(link.pathname + link.search + link.hash);
  };
  addEventListener("popstate", onPop);
  document.addEventListener("click", onClick);
  return () => { removeEventListener("popstate", onPop); document.removeEventListener("click", onClick); };
}
