/**
 * The command palette. It goes anywhere by name and finds texts by what somebody saw in an app. Without anything typed it offers where
 * somebody was before, then what there is in this app, then everything else. It can also be opened on one list alone: the apps, the
 * languages of an app, the images of a repository. That list is then named in front of the field, and Backspace leaves it.
 */
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import type { Found } from "../server/texts";
import { loosely } from "../shared/texts";
import { AppIcon, Mark } from "./app-parts";
import { languageOf, projectOf, workspace, type LanguageState, type ProjectState } from "./data";
import { t } from "./i18n";
import { showKeys } from "./keys";
import { callAction } from "./live";
import { go, lastPlace, newLanguageUrl, projectUrl, roundUrl, route, settingsUrl, textsUrl } from "./router";
import { Icon, Kbd, projectName, Said } from "./ui";

const writes = { ownedWrite: true };

export type Row = {
  id: string; name: string;
  /** What it belongs to, said quietly behind the name. */
  detail?: string;
  /** Other words people may type for it. */
  words?: string;
  /** Said above the first row of a group. */
  group?: string;
  /** What fits equally well is sorted by this, the smallest first. */
  order?: number;
  lead?: () => JSX.Element; mark?: () => JSX.Element;
  text?: Found;
  to?: string; run?: () => void;
};
export type List = { name: string; placeholder: string; rows: () => Row[] };

const [opened, setOpened] = createSignal<{ list?: List } | undefined>(undefined, writes);
export const openPalette = (list?: List) => setOpened({ list });

const appRow = (project: ProjectState): Row => ({
  id: project.project, name: projectName(project.project), to: projectUrl(project.project), order: 0,
  lead: () => <AppIcon project={project.project} />, mark: () => <Mark project={project} languages={project.languages} app />,
});
const languageRow = (project: ProjectState, language: LanguageState): Row => ({
  id: `${project.project} ${language.locale}`, name: language.name, detail: projectName(project.project), to: lastPlace(project.project, language.locale), order: 1,
  lead: () => <AppIcon project={project.project} />, mark: () => <Mark project={project} languages={[language]} />,
});
/** A page of an app, found by its name and the app's. */
const pageOf = (project: ProjectState, name: string, to: string, icon: "settings" | "plus" | "today"): Row => ({ id: to, name, detail: projectName(project.project), to, order: 3, lead: () => <Icon name={icon} /> });

export const appList = (): List => ({ name: t("apps"), placeholder: t("findApp"), rows: () => (workspace()?.projects ?? []).map(appRow) });
export const languageList = (project: string): List => ({
  name: projectName(project), placeholder: t("findLanguage"),
  rows: () => { const state = projectOf(project); return (state?.languages ?? []).map(language => ({ ...languageRow(state!, language), detail: undefined, lead: undefined })); },
});

const here = () => (route().parts[0] === "p" ? projectOf(route().parts[1] ?? "") : undefined);
const ownPages = (project: ProjectState): Row[] => [
  { ...pageOf(project, t("overview"), projectUrl(project.project), "today") },
  { ...pageOf(project, t("settings"), settingsUrl(project.project), "settings") },
  ...(project.texts !== null ? [pageOf(project, t("addLanguage"), newLanguageUrl(project.project), "plus")] : []),
];
const pages = (): Row[] => ([
  ["/", t("today"), "today", "home start report"], ["/apps", t("allApps"), "menu", "apps projects list"],
  ["/settings", t("settings"), "settings", "presets languages voices"], ["/connect", t("connectShort"), "plus", "repository add github gitea"], ["/account", t("account"), "person", "token api ai model language profile"],
] as const).map(([to, name, icon, words]): Row => ({ id: to, name, words, to, order: 2, lead: () => <Icon name={icon} /> }));
const keysRow = (): Row => ({ id: "keys", name: t("keysTitle"), words: "shortcuts keyboard help", run: showKeys, order: 2, lead: () => <Icon name="keys" />, mark: () => <Kbd keys="?" /> });

/** The overview of the keys is of no use where there are none. */
const hasKeys = () => !matchMedia("(hover: none), (max-width: 860px)").matches;

const RECENT = "schmaeh.recent";
const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) ?? "[]"); } catch { return []; } };
/** Where somebody is, if that is an app or a language. */
const placeNow = () => { const [first, project, locale] = route().parts; return first === "p" && project && projectOf(project) ? (locale && languageOf(project, locale) ? `${project} ${locale}` : project) : undefined; };
function recentRows(): Row[] {
  const now = placeNow();
  return readRecent().filter(place => place !== now).flatMap(place => {
    const [project, locale] = place.split(" ") as [string, string?], state = projectOf(project), language = locale && languageOf(project, locale);
    return !state || (locale && !language) ? [] : [language ? languageRow(state, language) : appRow(state)];
  }).slice(0, 4);
}

const headed = (group: string, rows: Row[]): Row[] => rows.map(row => ({ ...row, id: `${group} ${row.id}`, group }));
/** What there is before anything is typed. */
function offered(): Row[] {
  const project = here();
  return [
    ...headed(t("recentTitle"), recentRows()),
    ...(project ? headed(projectName(project.project), ownPages(project).map(row => ({ ...row, detail: undefined }))) : headed(t("apps"), (workspace()?.projects ?? []).map(appRow))),
    ...headed(t("goTo"), [...pages(), ...(hasKeys() ? [keysRow()] : [])]),
  ];
}
/** Everything that has a name. */
function named(): Row[] {
  const now = here()?.project;
  return [...(workspace()?.projects ?? []).flatMap(project => [
    appRow(project),
    ...project.languages.flatMap((language): Row[] => [
      languageRow(project, language),
      ...(language.missing ? [{ ...languageRow(project, language), id: `${project.project} ${language.locale} missing`, name: `${language.name}, ${t("writeMissing")}`, to: roundUrl(project.project, language.locale, "missing"), order: 1.5, lead: () => <Icon name="edit" /> }] : []),
    ]),
    ...ownPages(project).slice(1),
  // Of the same language in many apps, the one of this app is meant.
  ].map(row => (project.project === now ? { ...row, order: row.order! - 1 } : row))), ...pages(), keysRow()];
}

/** The rows that fit what was typed, the best first: the whole name, its start, the start of a word in it, words of it and what it belongs to, any part. */
function fitting(rows: Row[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).map(loosely), whole = words.join("\\s+");
  const exact = new RegExp(`^${whole}$`), start = new RegExp(`^${whole}`), part = new RegExp(whole), starts = words.map(word => new RegExp(`(^|[^\\p{L}\\p{N}])${word}`, "u"));
  const fit = (row: Row) => {
    const name = row.name.toLowerCase();
    return exact.test(name) ? 5 : start.test(name) ? 4 : starts.every(word => word.test(name)) ? 3 : starts.every(word => word.test(`${name} ${row.detail ?? ""} ${row.words ?? ""}`.toLowerCase())) ? 2 : part.test(name) ? 1 : 0;
  };
  return rows.map(row => ({ row, fit: fit(row) })).filter(item => item.fit).sort((a, b) => b.fit - a.fit || (a.row.order ?? 0) - (b.row.order ?? 0)).map(item => item.row);
}

function Open(props: { list?: List }) {
  const [list, setList] = createSignal(untrack(() => props.list), writes);
  const [query, setQuery] = createSignal("", writes);
  const [texts, setTexts] = createSignal<Found[] | undefined>(undefined, writes);
  const [failed, setFailed] = createSignal(false, writes);
  const [at, setAt] = createSignal(0, writes);
  let box!: HTMLDialogElement, field!: HTMLInputElement, asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  createEffect(() => (list() ? "" : query().trim()), words => {
    clearTimeout(timer);
    const turn = ++asked;
    if (words.length < 2) { setTexts(undefined); return; }
    timer = setTimeout(async () => {
      try {
        const answer: { texts: Found[] } = await callAction("texts.search", { query: words });
        if (turn === asked) { setTexts(answer.texts); setFailed(false); }
      } catch { if (turn === asked) { setTexts([]); setFailed(true); } }
    }, 160);
  });

  const rows = createMemo((): Row[] => {
    const words = query().trim(), only = list();
    if (only) return words ? fitting(only.rows(), words) : only.rows();
    if (!words) return offered();
    return [
      // A sentence is no name, however many names have a letter of it.
      ...(words.length > 1 && words.split(/\s+/).length <= 4 ? fitting(named(), words).slice(0, 7) : []),
      ...(texts() ?? []).map((text): Row => ({ id: `${text.project} ${text.locale} ${text.key}`, name: text.source, group: t("texts"), text, to: textsUrl(text.project, text.locale, { text: text.key }), lead: () => <AppIcon project={text.project} /> })),
    ];
  });

  // The focus goes back to where it was before the page that is opened takes it.
  const close = () => { box.close(); setOpened(undefined); };
  const choose = (row: Row | undefined) => { if (!row) return; close(); if (row.to) go(row.to); else row.run?.(); };
  function keys(event: KeyboardEvent) {
    if (event.isComposing) return;
    const last = rows().length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setAt(event.key === "ArrowDown" ? (at() >= last ? 0 : at() + 1) : at() <= 0 ? Math.max(0, last) : at() - 1);
      requestAnimationFrame(() => box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }));
    } else if (event.key === "Enter") choose(rows()[at()]);
    else if (event.key === "Backspace" && list() && !query()) { setList(undefined); setAt(0); }
    // There is nothing else to go to in here.
    else if (event.key !== "Tab") return;
    event.preventDefault();
  }
  onSettled(() => () => clearTimeout(timer));

  return (
    <dialog
      class="palette" aria-label={t("search")}
      ref={el => { box = el; queueMicrotask(() => { if (el.isConnected && !el.open) { el.showModal(); field.focus(); } }); }}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
    >
      <label class="palette-field">
        <Show when={list()} fallback={<Icon name="search" size={18} />}>{only => <span class="palette-list">{only().name}</span>}</Show>
        <input
          ref={el => { field = el; }} type="text" value={query()} placeholder={list()?.placeholder ?? t("findPlaceholder")} aria-label={list()?.placeholder ?? t("findPlaceholder")} role="combobox" autocomplete="off" spellcheck={false}
          aria-expanded="true" aria-controls="found" aria-autocomplete="list" aria-activedescendant={rows().length ? `row-${at()}` : undefined}
          onInput={event => { setQuery(event.currentTarget.value); setAt(0); box.querySelector(".found")!.scrollTop = 0; }} onKeyDown={keys}
        />
      </label>
      <div class="found" id="found" role="listbox" aria-label={t("found")}>
        <For each={rows()} keyed={row => row.id} fallback={<p class="hint" role="status">{list() ? t("nothingFound", { query: query() }) : failed() ? t("findFailed") : texts() || query().trim().length < 2 ? t("findNothing") : t("finding")}</p>}>{(row, i) => (
          <>
            <Show when={row().group && rows()[i() - 1]?.group !== row().group}><p class="found-group" aria-hidden="true">{row().group}</p></Show>
            <button type="button" role="option" id={`row-${i()}`} aria-selected={at() === i() ? "true" : "false"} tabindex="-1" onMouseMove={() => { if (at() !== i()) setAt(i()); }} onClick={() => choose(row())}>
              <Show when={row().lead}>{lead => <span class="found-lead">{lead()()}</span>}</Show>
              <Show when={row().text} fallback={<><span class="found-name">{row().name}<Show when={row().detail}><small>{row().detail}</small></Show></span>{row().mark?.()}</>}>
                {text => (
                  <span class="found-text">
                    <span class="hit-text"><Show when={text().value !== null} fallback={<em>{t("missing")}</em>}><Said kind={text().kind} value={text().value!} lang={text().locale} /></Show></span>
                    <span class="hit-source"><Said kind={text().kind} value={text().source} /></span>
                    <span class="hit-source">{projectName(text().project)}, {languageOf(text().project, text().locale)?.name ?? text().language}</span>
                  </span>
                )}
              </Show>
            </button>
          </>
        )}</For>
      </div>
    </dialog>
  );
}

export function Palette() {
  createEffect(placeNow, place => {
    if (place) try { localStorage.setItem(RECENT, JSON.stringify([place, ...readRecent().filter(item => item !== place)].slice(0, 12))); } catch {}
  });
  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = (event.target as Element | null)?.closest?.("input, textarea, .choice");
      const asks = (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey);
      // A question that waits for an answer comes first.
      if (!asks || (!opened() && document.querySelector("dialog[open]"))) return;
      event.preventDefault();
      if (opened()) document.querySelector<HTMLDialogElement>("dialog.palette")?.dispatchEvent(new Event("cancel", { cancelable: true })); else openPalette();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  return <Show when={opened()} keyed>{({ list }) => <Open list={list} />}</Show>;
}
