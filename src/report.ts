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
  | { kind: "missing"; id: string; amount: number; place: Place };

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
    items.push({ kind: "ai", id: `ai:${code}:${hit.map(item => item.language.problem!.jobId).sort().join(",")}`, amount: hit.reduce((sum, item) => sum + item.language.missing, 0), trouble: hit[0]!.language.problem!, places: hit });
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
  for (const place of places) {
    const amount = untouched(place.language);
    if (amount && !place.language.problem && !place.language.run) items.push({ kind: "missing", id: `missing:${place.project.project}:${place.language.locale}`, amount, place });
  }

  items.push(...start);

  // Something put off comes back when there is more of it than there was.
  const off = (item: Item) => item.amount <= (workspace.setAside[item.id] ?? -1);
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
