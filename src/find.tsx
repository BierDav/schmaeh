/** The question people come with: "I saw this somewhere." Finds texts by what an app showed, and places by name. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Found } from "../server/texts";
import { languageOf, workspace } from "./data";
import { t, type Key } from "./i18n";
import { callAction } from "./live";
import { go, newLanguageUrl, projectUrl, roundUrl, textsUrl } from "./router";
import { Icon, mod, Said, Sign } from "./ui";

const writes = { ownedWrite: true };
type Hit = { id: string; to: string; place?: { project: string; name: string }; text?: Found };
const pages: { key: Key; to: string; words: string }[] = [
  { key: "allApps", to: "/apps", words: "apps projects overview list" },
  { key: "connectTitle", to: "/connect", words: "connect repository add app github gitea" },
  { key: "account", to: "/account", words: "account settings token api ai model language profile" },
];

export function Find(props: { onLeave?: () => void }) {
  const [query, setQuery] = createSignal("", writes);
  const [texts, setTexts] = createSignal<Found[] | undefined>(undefined, writes);
  const [open, setOpen] = createSignal(false, writes);
  const [at, setAt] = createSignal(0, writes);
  const [failed, setFailed] = createSignal(false, writes);
  let field!: HTMLInputElement;
  let box!: HTMLDivElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;

  createEffect(() => query().trim(), words => {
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

  const places = createMemo((): Hit[] => {
    const words = query().trim().toLowerCase();
    if (words.length < 2 || words.split(" ").length > 3) return [];
    const every = (workspace()?.projects ?? []).flatMap(project => [
      { id: project.project, to: projectUrl(project.project), place: { project: project.project, name: "" } },
      ...project.languages.flatMap(language => [
        { id: `${project.project} ${language.locale}`, to: textsUrl(project.project, language.locale), place: { project: project.project, name: language.name } },
        ...(language.missing ? [{ id: `${project.project} ${language.locale} missing`, to: roundUrl(project.project, language.locale, "missing"), place: { project: project.project, name: `${language.name}, ${t("writeMissing")} (${language.missing})` } }] : []),
      ]),
      ...(project.texts !== null ? [{ id: `${project.project} new`, to: newLanguageUrl(project.project), place: { project: project.project, name: t("addLanguage") } }] : []),
    ]).filter(item => words.split(" ").every(word => `${item.place.project} ${item.place.name}`.toLowerCase().includes(word)));
    // An app comes before the many languages of another one.
    every.sort((a, b) => Number(Boolean(a.place.name)) - Number(Boolean(b.place.name)));
    return [...every.slice(0, 6), ...pages.filter(page => `${t(page.key)} ${page.words}`.toLowerCase().includes(words)).map(page => ({ id: page.to, to: page.to, place: { project: "", name: t(page.key) } }))];
  });
  const hits = createMemo((): Hit[] => [...places(), ...(texts() ?? []).map(text => ({ id: `${text.project} ${text.locale} ${text.key}`, to: textsUrl(text.project, text.locale, { text: text.key }), text }))]);

  const leave = () => { setOpen(false); field.blur(); props.onLeave?.(); };
  const choose = (hit: Hit | undefined) => { if (!hit) return; go(hit.to); setQuery(""); setTexts(undefined); leave(); };
  function keys(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.min(Math.max(0, at() + (event.key === "ArrowDown" ? 1 : -1)), hits().length - 1);
      setAt(next);
      requestAnimationFrame(() => box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }));
    } else if (event.key === "Enter") { event.preventDefault(); choose(hits()[at()]); }
    else if (event.key === "Escape") { event.preventDefault(); if (query()) setQuery(""); else leave(); }
  }
  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = (event.target as Element | null)?.closest?.("input, textarea, select");
      if ((event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey)) {
        event.preventDefault();
        field.focus();
        field.select();
      }
    };
    const onClick = (event: MouseEvent) => { if (!box.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("click", onClick); clearTimeout(timer); };
  });

  return (
    <div class="finder" ref={el => { box = el; }}>
      <label class="find">
        <Icon name="search" />
        <input
          ref={el => { field = el; }} type="search" value={query()} placeholder={t("findPlaceholder")} aria-label={t("findPlaceholder")} role="combobox" autocomplete="off"
          aria-expanded={open() && query().trim().length > 1 ? "true" : "false"} aria-controls="found" aria-activedescendant={hits().length ? `hit-${at()}` : undefined}
          onFocus={() => setOpen(true)} onInput={event => { setQuery(event.currentTarget.value); setAt(0); setOpen(true); }} onKeyDown={keys}
        />
        <span class="find-key" aria-hidden="true">{mod}K</span>
      </label>
      <Show when={open() && query().trim().length > 1}>
        <div class="found" id="found" role="listbox" aria-label={t("found")}>
          <For each={hits()} keyed={hit => hit.id} fallback={<p class="hint" role="status">{failed() ? t("findFailed") : texts() ? t("findNothing") : t("finding")}</p>}>{(hit, i) => (
            <button type="button" role="option" id={`hit-${i()}`} aria-selected={at() === i() ? "true" : "false"} tabindex="-1" onMouseMove={() => setAt(i())} onClick={() => choose(hit())}>
              <Show when={hit().text} fallback={<span class="hit-place"><Show when={hit().place!.project}><Sign project={hit().place!.project} /></Show> {hit().place!.name}</span>}>
                {text => (
                  <>
                    <span class="hit-text"><Show when={text().value !== null} fallback={<em>{t("missing")}</em>}><Said kind={text().kind} value={text().value!} lang={text().locale} /></Show></span>
                    <span class="hit-source"><Said kind={text().kind} value={text().source} /></span>
                    <span class="hit-where"><Sign project={text().project} /> {languageOf(text().project, text().locale)?.name ?? text().language}</span>
                  </>
                )}
              </Show>
            </button>
          )}</For>
        </div>
      </Show>
    </div>
  );
}
