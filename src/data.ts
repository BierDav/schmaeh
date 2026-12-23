/** What the server knows, kept current by its event stream, and what this browser has not sent yet. */
import { createSignal } from "solid-js";
import type { Workspace } from "../server/workspace";
import type { Text } from "../shared/texts";
import type { AuthConfig } from "./connect-types";
import { shownName } from "./languages";
import { callAction, coalesce, RequestError } from "./live";

export type { LanguageState, ProjectState, Happening, Trouble, Workspace } from "../server/workspace";
export type TextList = {
  catalog: string;
  sourceLocale: string;
  voice: { locale: string; name: string; parentLocale: string; instructions: string; glossary: Record<string, string> };
  texts: Text[];
};

const writes = { ownedWrite: true };
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export const [auth, setAuth] = createSignal<AuthConfig | undefined>(undefined, writes);
export const [authError, setAuthError] = createSignal("", writes);

const [workspace, setWorkspace] = createSignal<Workspace | undefined>(undefined, writes);
const [workspaceError, setWorkspaceError] = createSignal("", writes);
export { workspace, workspaceError };

export async function loadWorkspace(): Promise<void> {
  try {
    const data = await callAction("workspace.get") as Workspace;
    const named = <T extends { locale: string; name: string }>(item: T): T => ({ ...item, name: shownName(item.locale, item.name) });
    setWorkspace({
      ...data,
      projects: data.projects.map(project => ({ ...project, languages: project.languages.map(named), removed: project.removed.map(named) })),
      disconnected: data.disconnected.map(item => ({ ...item, languages: item.languages.map(named) })),
      lately: data.lately.map(item => ("language" in item ? { ...item, language: shownName(item.locale, item.language) } : item)),
    });
    setWorkspaceError("");
  } catch (cause) {
    // The session has ended: the sign-in page says so better than an error.
    if (cause instanceof RequestError && cause.status === 401) setAuth(current => current && { ...current, user: null });
    else setWorkspaceError(messageOf(cause));
  }
}
export const refreshWorkspace = coalesce(loadWorkspace);
export const forgetWorkspace = () => { setWorkspace(undefined); setLists({}); };

export const projectOf = (project: string) => workspace()?.projects.find(item => item.project === project);
export const languageOf = (project: string, locale: string) => projectOf(project)?.languages.find(item => item.locale === locale);

const [lists, setLists] = createSignal<Record<string, TextList>>({}, writes);
const [listErrors, setListErrors] = createSignal<Record<string, string>>({}, writes);
const listId = (project: string, locale: string) => `${project} ${locale}`;
export const textsOf = (project: string, locale: string): TextList | undefined => lists()[listId(project, locale)];
export const textsError = (project: string, locale: string): string => listErrors()[listId(project, locale)] ?? "";

export async function loadTexts(project: string, locale: string): Promise<void> {
  const id = listId(project, locale);
  try {
    const list = await callAction("texts.list", { project, locale }) as TextList;
    setLists(all => ({ ...all, [id]: list }));
    setListErrors(all => ({ ...all, [id]: "" }));
  } catch (cause) {
    setListErrors(all => ({ ...all, [id]: messageOf(cause) }));
  }
}

const reloads = new Map<string, () => void>();
export function refreshTexts(project: string, locale: string) {
  const id = listId(project, locale);
  if (!reloads.has(id)) reloads.set(id, coalesce(() => loadTexts(project, locale)));
  reloads.get(id)!();
}

/** Shows a change at once; the server's answer follows with the next event. */
export function patchText(project: string, locale: string, key: string, change: Partial<Text>) {
  const id = listId(project, locale);
  setLists(all => {
    const list = all[id];
    return list ? { ...all, [id]: { ...list, texts: list.texts.map(text => (text.key === key ? { ...text, ...change } : text)) } } : all;
  });
}

/** Reacts to a change on the server, whoever made it. */
export function onServerChange(event: { type: string; project: string; locale?: string }) {
  refreshWorkspace();
  for (const id of Object.keys(lists())) {
    const [project, locale] = id.split(" ") as [string, string];
    if (project === event.project && (!event.locale || event.locale === locale) && event.type !== "job") refreshTexts(project, locale);
  }
}

// Texts someone typed but has not saved. They survive leaving the page, switching projects and closing the tab.
const UNSENT = "schmaeh.unsent";
export type Unsent = { project: string; locale: string; key: string; value: string; at: number };
const readUnsent = (): Record<string, Unsent> => { try { return JSON.parse(localStorage.getItem(UNSENT) ?? "{}"); } catch { return {}; } };
const [unsent, setUnsent] = createSignal<Record<string, Unsent>>(readUnsent(), writes);
const unsentId = (project: string, locale: string, key: string) => `${project} ${locale} ${key}`;
export const unsentText = (project: string, locale: string, key: string): string | undefined => unsent()[unsentId(project, locale, key)]?.value;
/** What somebody was writing. An emptied field has nothing left to go back to. */
export const unsentTexts = () => Object.values(unsent()).filter(item => item.value.trim()).sort((a, b) => b.at - a.at);

/**
 * A voice as somebody was describing it. For an existing language, `locale` is its tag. For new languages it is
 * @ and the preset id, for the preset dialog + and its starting id. Older drafts used an empty string.
 */
export type UnsentVoice = { project: string; locale: string; tag: string; name: string; parentLocale: string; instructions: string; glossary: Record<string, string>; preset?: string; everybody?: boolean; at: number };
const UNSENT_VOICES = "schmaeh.unsentVoices";
const readVoices = (): Record<string, UnsentVoice> => { try { return JSON.parse(localStorage.getItem(UNSENT_VOICES) ?? "{}"); } catch { return {}; } };
const [voices, setVoices] = createSignal<Record<string, UnsentVoice>>(readVoices(), writes);
export const unsentVoice = (project: string, locale: string): UnsentVoice | undefined => voices()[`${project} ${locale}`];
export const unsentVoices = () => Object.values(voices()).sort((a, b) => b.at - a.at);
export function keepVoice(project: string, locale: string, voice: Omit<UnsentVoice, "project" | "locale" | "at"> | undefined) {
  setVoices(all => {
    const { [`${project} ${locale}`]: _old, ...next } = all;
    if (voice) next[`${project} ${locale}`] = { ...voice, project, locale, at: Date.now() };
    try { localStorage.setItem(UNSENT_VOICES, JSON.stringify(next)); } catch {}
    return next;
  });
}

export function keepUnsent(project: string, locale: string, key: string, value: string | undefined) {
  setUnsent(all => {
    const next = { ...all };
    if (value === undefined) delete next[unsentId(project, locale, key)];
    else next[unsentId(project, locale, key)] = { project, locale, key, value, at: Date.now() };
    try { localStorage.setItem(UNSENT, JSON.stringify(next)); } catch {}
    return next;
  });
}
