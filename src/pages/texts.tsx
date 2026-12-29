import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { matchSeen, needsLook, partsOf, unseen, type Text } from "../../shared/texts";
import { AppName } from "../app-parts";
import { languageOf, loadTexts, projectOf, textsError, textsOf, unsentText } from "../data";
import { Desk, reasonFor, type Outcome } from "../desk";
import { t } from "../i18n";
import { pushToast } from "../live";
import { go, roundUrl, route, withQuery, type RoundOf } from "../router";
import { problemText } from "../problems";
import { checkText, sayWhatIsKept } from "../text-actions";
import { Failed, Icon, Notice, Progress, Said, tn, Waiting, when } from "../ui";
import { LanguageHead } from "./place";
import { fetchTexts, stopRun, translate } from "./today";
import { partTitle } from "../words";

const writes = { ownedWrite: true };
type Filter = "all" | "look" | "unread" | "missing";
export const matches: Record<Filter, (text: Text) => boolean> = {
  all: () => true, look: needsLook, unread: unseen, missing: text => text.value === null,
};
/** Developers paste keys. Anybody else would not know why "du" finds everything about a product. */
export const byKey = (key: string, search: string) => (search.includes(".") ? key.toLowerCase().includes(search.toLowerCase()) : key.split(".").at(-1)!.toLowerCase() === search.toLowerCase());
export const isNarrow = () => matchMedia("(max-width: 860px)").matches;

export function TextsPage(props: { project: string; locale: string }) {
  const list = () => textsOf(props.project, props.locale);
  createEffect(() => [props.project, props.locale] as const, ([project, locale]) => sayWhatIsKept(project, locale));
  const language = () => languageOf(props.project, props.locale);
  const project = () => projectOf(props.project);
  const filter = (): Filter => { const show = route().query.get("show"); return show === "look" || show === "unread" || show === "missing" ? show : "all"; };
  const query = () => route().query.get("q") ?? "";
  /** Counted up when the list should let go of what has been dealt with. */
  const [fresh, setFresh] = createSignal(0, writes);
  const [limit, setLimit] = createSignal(120, writes);
  let sentinel: HTMLElement | undefined;
  let scroller: HTMLElement | undefined;

  createEffect(() => [props.project, props.locale] as const, ([name, locale]) => { void loadTexts(name, locale); });

  // Keep the reading and writing lists stable. Worth a look is a queue of unresolved concerns.
  let session = "";
  let stay = new Set<string>();
  const shown = createMemo(() => {
    const texts = list()?.texts ?? [];
    const wanted = matches[filter()];
    const search = query().trim();
    const now = `${props.project} ${props.locale} ${filter()} ${search} ${fresh()}`;
    if (now !== session) { session = now; stay = new Set(); }
    const found = texts.filter(text => {
      if (stay.has(text.key)) return true;
      const ok = wanted(text) && (!search || byKey(text.key, search) ||
        Math.max(text.value ? matchSeen(text.kind, text.value, search, props.locale) : 0, matchSeen(text.kind, text.source, search, list()!.sourceLocale)) >= 0.5);
      if (ok && (filter() === "unread" || filter() === "missing")) stay.add(text.key);
      return ok;
    });
    return found;
  });
  const parts = createMemo(() => partsOf((list()?.texts ?? []).map(text => text.key)));
  const count = (which: Filter) => (list()?.texts ?? []).filter(matches[which]).length;
  const oldest = () => (list()?.texts ?? []).filter(unseen).map(text => text.updatedAt ?? "").filter(Boolean).sort()[0];
  const asked = () => route().query.get("text");
  const selected = createMemo(() => {
    const key = asked();
    const texts = list()?.texts;
    if (!texts) return undefined;
    if (key) return texts.find(text => text.key === key);
    return isNarrow() ? undefined : shown()[0];
  });
  const groups = createMemo(() => {
    const result: { part: string; texts: Text[] }[] = [];
    const at = shown().findIndex(text => text.key === selected()?.key);
    for (const text of shown().slice(0, Math.max(limit(), at + 40))) {
      const part = parts().get(text.key) ?? "";
      if (result.at(-1)?.part !== part) result.push({ part, texts: [] });
      result.at(-1)!.texts.push(text);
    }
    return result;
  });

  const open = (key: string, how: "push" | "replace" = "push") => go(withQuery({ text: key }), { replace: how === "replace" });
  const reveal = (key: string) => requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-text="${CSS.escape(key)}"]`);
    row?.scrollIntoView({ block: "nearest" });
    // Otherwise the next Enter would open the row that was left.
    if (document.activeElement?.matches(".row")) row?.focus({ preventScroll: true });
  });
  function step(by: number, from = selected()?.key): boolean {
    const keys = shown().map(text => text.key);
    const next = keys[keys.indexOf(from ?? "") + by];
    if (!next) return false;
    open(next, "replace");
    reveal(next);
    return true;
  }
  function done(key: string, how: Outcome, advance: boolean) {
    if (filter() === "look") {
      // The write may already have removed this row. listTexts orders the remaining rows by key.
      if (!advance) return open(key, "replace");
      const next = shown().find(text => text.key > key) ?? shown().find(text => text.key !== key);
      if (!next) return go(withQuery({ text: undefined }), { replace: true });
      open(next.key, "replace");
      reveal(next.key);
      return;
    }
    if (!advance) return;
    if (!step(1)) pushToast(how === "changed" ? t("lastSaved") : t("lastOne"), "success");
  }
  const show = (which: Filter) => go(withQuery({ show: which === "all" ? undefined : which, text: undefined, q: query() || undefined }), { replace: true });

  /** What can be marked without looking at it: the odd ones wait for a decision. */
  const readable = () => shown().filter(text => unseen(text) && !needsLook(text));
  async function readAll() {
    const texts = readable();
    if (await checkText(props.project, props.locale, texts)) {
      setFresh(now => now + 1);
      pushToast(tn("markedRead", texts.length), "success", { label: t("undo"), run: () => void checkText(props.project, props.locale, texts, false) });
    }
  }

  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector("dialog[open]") || (event.target as Element | null)?.closest?.("input, textarea, .choice, .menu")) return;
      const by = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
      if (by && step(by)) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    const more = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setLimit(current => current + 120); }, { root: null, rootMargin: "600px" });
    if (sentinel) more.observe(sentinel);
    return () => { document.removeEventListener("keydown", onKey); more.disconnect(); };
  });

  // The list arrives after the address does.
  createEffect(() => (list() ? asked() : undefined), key => { if (key) reveal(key); });

  const chip = (which: Filter, label: string) => (
    <button type="button" class="chip" aria-pressed={filter() === which ? "true" : "false"} onClick={() => show(which)}><Show when={which !== "all"}><i class="mark" data-state={which} aria-hidden="true" /></Show>{label} <span>{count(which).toLocaleString()}</span></button>
  );
  const row = (text: Text) => {
    const half = () => unsentText(props.project, props.locale, text.key);
    const state = () => (text.value === null ? "missing" : needsLook(text) ? "look" : unseen(text) ? "unread" : "ok");
    // In a list of nothing but odd texts, what is odd about each says more than that it is.
    const why = () => (filter() === "look" && text.value !== null && text.concern ? reasonFor(text.concern) : "");
    const label = () => (text.value === null ? t("missing") : needsLook(text) ? (why() ? "" : t("worthALook")) : unseen(text) ? t("notRead") : "");
    return (
      <li>
        <button type="button" class="row" data-text={text.key} data-state={state()} aria-current={selected()?.key === text.key ? "true" : undefined} onClick={() => open(text.key)}>
          <span class="mark" aria-hidden="true" />
          <span class="row-text">
            <Show when={text.value !== null} fallback={<Said kind={text.kind} value={text.source} lang={list()!.sourceLocale} />}><Said kind={text.kind} value={text.value!} lang={props.locale} /></Show>
            <span class="row-source">{half() !== undefined ? <em>{t("unfinished")}</em> : null}<Show when={text.value !== null}><Said kind={text.kind} value={text.source} lang={list()!.sourceLocale} /></Show></span>
            <Show when={why()}><span class="row-why">{why()}</span></Show>
          </span>
          <Show when={label()}><span class="row-state">{label()}</span></Show>
        </button>
      </li>
    );
  };

  return (
    <div class="texts" data-open={asked() ? "" : undefined}>
      <LanguageHead project={props.project} locale={props.locale} />
      <Show when={project()?.texts !== null} fallback={
        <Notice title={t("fetchTitle")} action={<button type="button" class="primary" onClick={() => void fetchTexts(project()!)}>{t("fetchAction")}</button>}>{t("fetchText")}</Notice>
      }>
      <Show when={list()} fallback={<Show when={textsError(props.project, props.locale)} fallback={<div class="columns"><Waiting lines={9} /></div>}><Failed what={textsError(props.project, props.locale)} retry={() => void loadTexts(props.project, props.locale)} /></Show>}>
        <Show when={language()?.run}>{run => <div class="working"><p><strong>{t("aiWriting")}</strong> {t("aiWritingDone", { done: run().done, total: run().total })}</p><Progress done={run().done} total={run().total} label={t("aiWriting")} /><button type="button" class="link" onClick={() => void stopRun(props.project, run().id)}>{t("stop")}</button></div>}</Show>
        <Show when={!language()?.run && (filter() === "all" || filter() === "missing") && language()?.problem}>{problem => {
          const why = () => problemText(problem().code);
          return (
            <div class="working failed">
              <p><strong>{tn("aiTrouble", language()!.missing)}</strong> {why().what} {t("happenedAt", { when: when(problem().at) })} {why().todo}</p>
              <div class="actions">
                <Show when={why().help === "account"}><a class="button" href="/settings#ai">{t("openAiSettings")}</a></Show>
                <button type="button" onClick={() => void translate([{ project: project()!, language: language()! }])}>{t("tryAgain")}</button>
              </div>
            </div>
          );
        }}</Show>
        <div class="columns">
          <section class="list" aria-label={t("texts")} ref={el => { scroller = el; }}>
            <div class="list-head">
              <label class="find">
                <Icon name="search" />
                <input type="search" value={query()} placeholder={t("findHere")} aria-label={t("findHere")} onInput={event => go(withQuery({ q: event.currentTarget.value || undefined, text: undefined }), { replace: true })} />
              </label>
              <div class="chips" role="group" aria-label={t("showOnly")}>
                {chip("all", t("all"))}
                <Show when={count("look") || filter() === "look"}>{chip("look", t("worthALook"))}</Show>
                <Show when={count("unread") || filter() === "unread"}>{chip("unread", t("notRead"))}</Show>
                <Show when={count("missing") || filter() === "missing"}>{chip("missing", t("missing"))}</Show>
              </div>
              <Show when={filter() === "unread" && oldest()}><p class="hint">{t("unreadNote", { when: when(oldest()) })}<Show when={count("unread") - readable().length}>{odd => ` ${tn("oddStay", odd())}`}</Show></p></Show>
              <Show when={filter() !== "all" && count(filter())}>
                <div class="list-actions">
                  <a class="button" href={roundUrl(props.project, props.locale, filter() as RoundOf)}>{t("oneByOne")}</a>
                  <Show when={filter() === "unread" && readable().length}>{amount => <button type="button" onClick={() => void readAll()}>{tn("markAllRead", amount())}</button>}</Show>
                  <Show when={filter() === "missing" && language() && project()}>
                    <button type="button" disabled={Boolean(language()!.run)} onClick={() => void translate([{ project: project()!, language: language()! }])}>{t("letAi")}</button>
                  </Show>
                </div>
              </Show>
            </div>
            <For each={groups()} keyed={group => group.part} fallback={
              <Notice title={query() ? t("nothingFound", { query: query() }) : filter() === "all" ? t("noTexts") : t("nothingLeft")} action={<button type="button" onClick={() => go(withQuery({ show: undefined, q: undefined, text: undefined }), { replace: true })}>{t("showAll")}</button>} />
            }>{group => (
              <section class="part">
                <h2>{group().part ? partTitle(group().part) : t("otherTexts")}</h2>
                <ul><For each={group().texts} keyed={text => text.key}>{text => <>{(() => { const current = createMemo(() => text()); return <Show when={current()} keyed>{item => row(item)}</Show>; })()}</>}</For></ul>
              </section>
            )}</For>
            <span class="sentinel" ref={el => { sentinel = el; }} />
          </section>
          <section class="detail" aria-label={t("chosenText")}>
            <Show when={asked()}><p class="whose"><AppName project={props.project} link /> {language()?.name ?? props.locale}</p></Show>
            <Show when={selected()?.key} keyed fallback={<Show when={asked()} fallback={<Show when={shown().length}><p class="hint">{t("chooseText")}</p></Show>}><Notice title={t("textGone")}>{t("textGoneText")}</Notice></Show>}>
              {key => <Show when={selected()}>{text => <Desk onward={filter() !== "all"} project={props.project} list={list()!} text={text()} onDone={(how, advance) => done(key, how, advance)} onOpen={key => { open(key); reveal(key); }} />}</Show>}
            </Show>
          </section>
        </div>
      </Show>
      </Show>
    </div>
  );
}
