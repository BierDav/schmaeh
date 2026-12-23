/** Turns the facts about all projects into the few things a person should hear about. */
import type { LanguageState, ProjectState, Trouble, Workspace } from "../server/workspace";

export type Place = { project: ProjectState; language: LanguageState };
export type Item =
  /** AI could not be reached or used. One cause is one item, however many languages it hit. */
  | { kind: "ai"; id: string; amount: number; trouble: Trouble; places: Place[] }
  | { kind: "git"; id: string; amount: number; trouble: Trouble; project: ProjectState }
  | { kind: "look"; id: string; amount: number; place: Place }
  | { kind: "empty"; id: string; amount: number; project: ProjectState }
  | { kind: "language"; id: string; amount: number; project: ProjectState }
  | { kind: "missing"; id: string; amount: number; place: Place }
  /** Texts missing in so many languages of one app that the app is the news, not each language. */
  | { kind: "gaps"; id: string; amount: number; project: ProjectState; languages: LanguageState[] };

export type Report = {
  needsYou: Item[];
  setAside: Item[];
  /** Agents at work right now. */
  running: Place[];
  /** What AI wrote and nobody has read, without anything looking odd. */
  unread: Place[];
};

/** Missing texts nobody has tried to translate; the ones AI got wrong are in "look". */
export const untouched = (language: LanguageState) => Math.max(0, language.missing - language.rejected);
export const toLook = (language: LanguageState) => language.odd + language.rejected;

/** Up to this many languages of an app are told one by one. */
const APART = 3;
export type Group = { project: ProjectState; languages: LanguageState[] };

/** Puts the languages of an app together where there are many of them; the others stay on their own. */
export function gather(places: Place[], always: (project: string) => boolean = () => false): Group[] {
  const apps = new Map<string, Group>();
  for (const { project, language } of places) {
    const group = apps.get(project.project) ?? { project, languages: [] };
    group.languages.push(language);
    apps.set(project.project, group);
  }
  return [...apps.values()].flatMap(group => (group.languages.length > APART || always(group.project.project) ? [group] : group.languages.map(language => ({ project: group.project, languages: [language] }))));
}

/**
 * How far something goes that is put off: up to this many texts, and failures of AI up to the last one so far, in seconds since 2026.
 * So the next failure is news, and one language less is not.
 */
export const extentOf = (item: Item) => (item.kind === "ai" ? Math.max(0, ...item.places.map(place => Math.floor((Date.parse(place.language.problem!.at ?? "") - Date.UTC(2026, 0)) / 1000) || 0)) : item.amount);

const lookId = (project: string, locale: string) => `look:${project}:${locale}`;

export function reportOf(workspace: Workspace, only?: string): Report {
  const projects = only ? workspace.projects.filter(item => item.project === only) : workspace.projects;
  const places = projects.flatMap(project => project.languages.map((language): Place => ({ project, language })));
  const items: Item[] = [];

  const failed = new Map<string, Place[]>();
  for (const place of places) {
    const code = place.language.problem?.code;
    if (code) failed.set(code, [...failed.get(code) ?? [], place]);
  }
  for (const [code, hit] of failed) {
    items.push({ kind: "ai", id: `ai:${code}`, amount: hit.reduce((sum, item) => sum + item.language.missing, 0), trouble: hit[0]!.language.problem!, places: hit });
  }
  for (const project of projects) {
    if (project.problem) items.push({ kind: "git", id: `git:${project.project}:${project.problem.at}`, amount: 1, trouble: project.problem, project });
  }
  const start: Item[] = [];
  for (const project of projects) {
    if (project.problem) continue;
    if (project.texts === null && !project.fetching) start.push({ kind: "empty", id: `empty:${project.project}`, amount: 1, project });
    else if (project.texts !== null && !project.languages.length) start.push({ kind: "language", id: `language:${project.project}`, amount: 1, project });
  }
  for (const place of places) {
    const amount = toLook(place.language);
    if (amount && !place.language.run) items.push({ kind: "look", id: lookId(place.project.project, place.language.locale), amount, place });
  }
  // Something put off comes back when there is more of it than there was.
  const off = (item: Item) => extentOf(item) <= (workspace.setAside[item.id] ?? -1);
  const lacking: Place[] = [];
  for (const place of places) {
    const amount = untouched(place.language), item = { kind: "missing" as const, id: `missing:${place.project.project}:${place.language.locale}`, amount, place };
    if (!amount || place.language.problem || place.language.run) continue;
    if (off(item)) items.push(item); else lacking.push(place);
  }
  // An app that was put off as a whole stays one item while its languages get done.
  const asApp = (project: string) => `missing:${project}`;
  for (const { project, languages } of gather(lacking, project => asApp(project) in workspace.setAside)) {
    const amount = languages.reduce((sum, language) => sum + untouched(language), 0);
    if (languages.length > 1 || asApp(project.project) in workspace.setAside) items.push({ kind: "gaps", id: asApp(project.project), amount, project, languages });
    else items.push({ kind: "missing", id: `missing:${project.project}:${languages[0]!.locale}`, amount, place: { project, language: languages[0]! } });
  }

  items.push(...start);

  return {
    needsYou: items.filter(item => !off(item)),
    setAside: items.filter(off),
    running: places.filter(place => place.language.run),
    unread: places.filter(place => place.language.unseen > 0 && !place.language.run),
  };
}

/** How much in a language waits for a person; the number in the navigation. What was put aside does not wait. */
export function waiting(workspace: Workspace, project: string, language: LanguageState): number {
  const amount = language.run ? 0 : toLook(language);
  return amount <= (workspace.setAside[lookId(project, language.locale)] ?? -1) ? 0 : amount;
}
