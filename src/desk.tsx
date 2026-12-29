/** One text: where it sits, what it says, why to look at it, and everything that can be done with it. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { concernAbout, needsLook, plain, pluralCounts, templateSamples, waits, withValues, type Concern, type Text } from "../shared/texts";
import type { Change } from "../server/texts";
import { keepUnsent, languageOf, unsentText, type TextList } from "./data";
import { TextField, troubleWith } from "./field";
import { languageName, t } from "./i18n";
import { callAction, pushToast, RequestError } from "./live";
import { problemText } from "./problems";
import { Sketch } from "./sketch";
import { checkText, saveText, shortly, undoText, unread } from "./text-actions";
import { alt, Icon, Kbd, mod, Said, when } from "./ui";
import { meaningsOf } from "./words";

const writes = { ownedWrite: true };
/** Whoever saved from the field goes on typing, when the next text is one to write. */
let typing = false;
export type Outcome = "kept" | "changed" | "skipped";

/** One sentence on why a text is worth a look. */
export function reasonFor(concern: Concern): string {
  const { word = "", term = "", target = "" } = concern.detail;
  switch (concern.code) {
    case "formal": return t("whyFormal", { word });
    case "informal": return t("whyInformal", { word });
    case "glossary": return t("whyGlossary", { term, target });
    case "long": return t("whyLong");
    case "english": return t("whyEnglish");
    case "ambiguous": {
      const [one = "", other = ""] = meaningsOf(word);
      return one ? t("whyAmbiguous", { word, one, other }) : t("whyAmbiguousPlain", { word });
    }
    case "replaced": return t("whyReplaced");
  }
}

function originLine(text: Text): string {
  const at = when(text.updatedAt);
  if (text.value === null) return "";
  if (text.origin === "ai") {
    const wrote = at ? t("byAiAt", { when: at }) : t("byAi");
    return `${wrote} ${text.checkedAt ? (text.checkedBy ? t("readBy", { name: text.checkedBy }) : t("readBySomeone")) : t("readByNobody")}`;
  }
  if (text.origin === "cli") return t("byCli", { name: text.author ?? t("someone"), when: at });
  if (text.origin === "human") return t("byPerson", { name: text.author ?? t("someone"), when: at });
  return t("byUnknown");
}

/** Mount one per text (keyed), so that nothing of the last text is left. */
export function Desk(props: {
  project: string;
  list: TextList;
  text: Text;
  /** One after the other: decisions move on by themselves, and single keys decide. */
  round?: boolean;
  /** Whether saving leads to the next text: in rounds, and in a list of what is left to do. */
  onward?: boolean;
  /** This round is for typing texts, so the field has the focus from the start. */
  writing?: boolean;
  onDone: (how: Outcome, advance: boolean) => void;
  onOpen?: (key: string) => void;
  onBack?: () => void;
  onLeave?: () => void;
}) {
  const locale = () => props.list.voice.locale;
  const id = () => props.text.key;
  const draft = () => unsentText(props.project, locale(), id());
  const saved = () => props.text.value ?? "";
  const value = () => draft() ?? saved();
  const dirty = () => draft() !== undefined && draft() !== saved();
  const trouble = createMemo(() => troubleWith(props.text, value(), locale()));
  const [busy, setBusy] = createSignal(false, writes);
  const [count, setCount] = createSignal(3, writes);
  const [suggestions, setSuggestions] = createSignal<string[] | undefined>(undefined, writes);
  const [asking, setAsking] = createSignal(false, writes);
  const [askFailed, setAskFailed] = createSignal("", writes);
  const [history, setHistory] = createSignal<Change[] | undefined>(undefined, writes);
  let field: HTMLTextAreaElement | undefined;

  const parentName = () => { const parent = props.list.voice.parentLocale; return languageOf(props.project, parent)?.name ?? languageName(parent); };
  const counts = createMemo(() => pluralCounts(props.text.source));
  const values = createMemo(() => (props.text.kind === "template" ? [...templateSamples(props.text.source, locale())] : []));
  /** Typing can settle what was odd, so the reason is looked for again in what is typed. */
  const concern = createMemo((): Concern | null => {
    const { concern } = props.text, { source, kind } = props.text;
    if (!concern || !dirty() || !value() || concern.code === "replaced") return concern;
    const { voice } = props.list;
    return concernAbout(id(), kind === "icu" ? { kind, source, args: props.text.args ?? [] } : { kind, source }, value(), voice, props.list.sourceLocale);
  });
  /** The first translation of a text can be taken back only as a whole. */
  const wasMissing = () => { const last = history()?.find(item => !item.undone); return Boolean(last && !last.before && last.value === props.text.value); };
  const shown = () => (trouble() && props.text.kind === "icu" ? saved() || props.text.source : value());

  function discard() {
    const typed = value(), { project } = props, at = locale(), key = id();
    edit(saved());
    pushToast(t("discarded"), "success", { label: t("undo"), run: () => keepUnsent(project, at, key, typed) });
  }
  /** What the text has said, newest first, each wording once; the oldest one is only known as what came before. */
  const versions = createMemo(() => {
    const all = (history() ?? []).map(change => ({ value: change.value, who: change.origin === "ai" ? t("versionAi", { when: when(change.at) }) : t("versionBy", { name: change.author ?? t("someone"), when: when(change.at) }), undone: change.undone }));
    const first = history()?.at(-1)?.before;
    if (first) all.push({ value: first, who: t("versionFirst"), undone: false });
    return all.filter((item, i) => all.findIndex(other => other.value === item.value) === i);
  });

  const edit = (next: string) => keepUnsent(props.project, locale(), id(), next === saved() ? undefined : next);

  async function save(advance: boolean) {
    if (busy() || !dirty() || !value() || trouble()) return;
    setBusy(true);
    const ok = await saveText(props.project, props.list, props.text, value());
    setBusy(false);
    if (!ok) return;
    typing = advance && document.activeElement === field;
    props.onDone("changed", advance);
  }

  function keep() {
    if (waits(props.text)) {
      const { project, text } = props, at = locale();
      void checkText(project, at, [text]).then(done => {
        if (done) pushToast(t("foundRight", { text: shortly(plain(text.kind, text.value ?? "", 3, at)) }), "success", { label: t("undo"), run: () => void unread(project, at, text) });
      });
    }
    props.onDone("kept", true);
  }

  async function ask(wish?: string) {
    if (asking()) return;
    setAsking(true);
    setAskFailed("");
    try {
      const answer: { suggestions: string[] } = await callAction("texts.suggest", { project: props.project, locale: locale(), key: id(), wish });
      setSuggestions(answer.suggestions.filter(item => item !== saved()));
    } catch (cause) {
      setAskFailed(cause instanceof RequestError && cause.problem ? problemText(cause.problem).what : t("suggestFailed"));
    } finally { setAsking(false); }
  }

  const loadHistory = async () => {
    const answer: { changes: Change[] } = await callAction("texts.history", { project: props.project, locale: locale(), key: id() }).catch(() => ({ changes: [] }));
    setHistory(answer.changes);
  };
  // The history belongs to what is saved, so it follows every save and undo.
  createEffect(() => props.text.updatedAt, () => { void loadHistory(); });

  function insert(name: string, sample: string) {
    if (!field) return;
    const token = new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`);
    const typed = field.value, start = field.selectionStart, end = field.selectionEnd;
    if (token.test(value()) && start === end) return field.focus();
    const before = typed.slice(0, start), after = typed.slice(end);
    const added = `${/[\p{L}\p{N}]$/u.test(before) ? " " : ""}${sample}${/^[\p{L}\p{N}]/u.test(after) ? " " : ""}`;
    edit(withValues(props.text.source, before + added + after, value(), locale()));
    requestAnimationFrame(() => { field!.focus(); field!.setSelectionRange(start + added.length, start + added.length); });
  }

  const pick = (suggestion: string) => { edit(suggestion); if (!props.round) field?.focus(); };

  onSettled(() => {
    // Somebody who looks at a doubtful text will want alternatives; have them ready. Whoever only passes by does not:
    // a pile of slow requests would hold up everything else, even saving.
    const ready = props.round && needsLook(props.text) ? setTimeout(() => void ask(), 350) : undefined;
    const hasKeys = matchMedia("(hover: hover)").matches;
    if ((typing && props.text.value === null) || (props.writing && hasKeys)) field?.focus({ preventScroll: true });
    typing = false;
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (event.altKey) {
        // Alt changes the letter on some keyboards, so go by the key itself.
        const number = /^Digit([1-4])$/.exec(event.code)?.[1], picked = number && suggestions()?.[Number(number) - 1];
        if (event.code === "KeyW") { event.preventDefault(); void ask(); }
        else if (picked) { event.preventDefault(); pick(picked); }
        else if (props.round && event.key === "ArrowDown") { event.preventDefault(); typing = document.activeElement === field; props.onDone("skipped", true); }
        else if (props.onBack && event.key === "ArrowUp") { event.preventDefault(); typing = document.activeElement === field; props.onBack(); }
        return;
      }
      const target = event.target as Element | null;
      const inField = target?.closest?.("input, textarea, .choice, [contenteditable]");
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        // Saving works from anywhere but another field, such as the search.
        if (inField && !target!.closest(".desk")) return;
        if (key === "s") { event.preventDefault(); void save(false); }
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (dirty() || !saved()) void save(Boolean(props.round || props.onward));
        else keep();
        return;
      }
      if (inField) return;
      if (key === "e") { event.preventDefault(); field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); return; }
      if (key === "w") { event.preventDefault(); void ask(); return; }
      const choice = suggestions()?.[Number(key) - 1];
      if (choice) { event.preventDefault(); pick(choice); return; }
      // In the list, the row of this text may still have the focus.
      if (event.key === "Enter" && (!target?.closest("button, a, summary") || target.matches(".row[aria-current]"))) {
        if (!dirty() && !(props.round ? saved() : waits(props.text))) return;
        event.preventDefault();
        if (dirty()) void save(Boolean(props.round || props.onward)); else keep();
      } else if (event.key === "ArrowLeft" && props.onBack) { event.preventDefault(); props.onBack(); }
      else if (event.key === "Escape" && props.onLeave && !document.querySelector(".menu[open]")) { event.preventDefault(); props.onLeave(); }
      else if (props.round && (key === "s" || event.key === "ArrowRight")) { event.preventDefault(); props.onDone("skipped", true); }
    };
    // On short screens a sticky action bar can cover the translation. Scroll only as far as
    // needed to reveal the field and its examples, leaving the sketch within reach above.
    const detail = field?.closest<HTMLElement>(".detail");
    let automatic = 0;
    if (detail) detail.scrollTop = automatic;
    const observer = new ResizeObserver(() => {
      if (!detail || detail.scrollTop !== automatic || matchMedia("(max-width: 860px)").matches) return;
      const help = detail.querySelector(".desk-help"), actions = detail.querySelector(".desk-actions");
      if (help && actions) {
        const overlap = help.getBoundingClientRect().bottom - actions.getBoundingClientRect().top;
        if (overlap > 0) {
          detail.scrollTop = Math.min(automatic + overlap + 8, detail.querySelector(".desk-stage")?.clientHeight ?? 0);
          automatic = detail.scrollTop;
        }
      }
    });
    if (detail) observer.observe(detail);
    document.addEventListener("keydown", onKey);
    return () => { observer.disconnect(); clearTimeout(ready); document.removeEventListener("keydown", onKey); };
  });

  function fieldKeys(event: KeyboardEvent) {
    if (event.key === "Escape") { event.stopPropagation(); (event.currentTarget as HTMLElement).blur(); }
  }

  return (
    <article class="desk" data-round={props.round ? "" : undefined} aria-label={plain(props.text.kind, props.text.source, 3, props.list.sourceLocale)}>
      <div class="desk-stage">
        <Sketch
          texts={props.list.texts} text={props.text} value={shown()} count={count()} lang={locale()} sourceLang={props.list.sourceLocale}
          onOpen={props.onOpen} parentLang={props.list.voice.parentLocale}
        >
          <Show when={counts().length}>
            <div class="counts" role="radiogroup" aria-label={t("tryNumber")}>
              <span>{t("tryNumber")}</span>
              <For each={counts()}>{number => (
                <button type="button" role="radio" aria-checked={count() === number ? "true" : "false"} onClick={() => setCount(number)}>{number}</button>
              )}</For>
            </div>
          </Show>
        </Sketch>
      </div>

      <div class="desk-work">
        <Show when={needsLook(props.text)}>
          <div class="why" data-settled={props.text.concern && !concern() ? "" : undefined}>
            <Show
              when={concern()}
              fallback={props.text.concern ? <p><Icon name="check" size={14} /> {t("settled")}</p> : (
                <>
                  <p>{t("whyRejected")}</p>
                  <blockquote lang={locale()}>{props.text.rejected}</blockquote>
                  <button type="button" class="link" onClick={() => { edit(props.text.rejected ?? ""); field?.focus(); }}>{t("startFromAi")}</button>
                </>
              )}
            >
              {concern => (
                <>
                  <p>{reasonFor(concern())} {concern().code === "replaced" ? t("whyReplacedBefore") : ""}</p>
                  <Show when={concern().code === "replaced"}>
                    <blockquote><Said kind={props.text.kind} value={concern().detail.before ?? ""} lang={locale()} /></blockquote>
                    <button type="button" class="link" onClick={() => edit(concern().detail.before ?? "")}>{t("useOld")}</button>
                  </Show>
                </>
              )}
            </Show>
          </div>
        </Show>

        <dl class="sources">
          <div><dt>{languageName(props.list.sourceLocale)}</dt><dd><Said kind={props.text.kind} value={props.text.source} count={count()} lang={props.list.sourceLocale} /></dd></div>
          <Show when={props.text.parentValue}>
            {parent => <div><dt>{parentName()}</dt><dd><Said kind={props.text.kind} value={parent()} count={count()} lang={props.list.voice.parentLocale} /></dd></div>}
          </Show>
        </dl>

        <form onSubmit={event => { event.preventDefault(); void save(Boolean(props.round || props.onward)); }}>
          <TextField
            ref={el => { field = el; }} text={props.text} value={value()} lang={locale()} sourceLang={props.list.sourceLocale} invalid={Boolean(trouble())} describedby="desk-help"
            placeholder={t("writeIn", { language: languageOf(props.project, locale())?.name ?? props.list.voice.name })} onInput={edit} onKeyDown={fieldKeys}
          />
          <div id="desk-help" class="desk-help">
            <Show
              when={trouble()}
              fallback={dirty() && !value() ? (
                <p>{t("emptyText")}{" "}
                  <Show when={wasMissing()}><button type="button" class="link" onClick={() => { edit(saved()); void undoText(props.project, locale(), { ...props.text, value: null }); }}>{t("makeMissing")}</button></Show>
                </p>
              ) : (
                <Show when={values().length} fallback={<Show when={props.text.source.includes("#") && counts().length}><p>{t("pluralHint")}</p></Show>}>
                  <p class="values">{t("valuesHint")} <For each={values()}>{([name, sample]) => <button type="button" onClick={() => insert(name, sample)}><span>{name}</span><bdi lang={locale()}>{sample}</bdi></button>}</For></p>
                </Show>
              )}
            >
              {problem => (
                <p class="trouble" role="alert">
                  {problem().message}{" "}
                  <Show when={problem().fix}>{fix => <button type="button" class="link" onClick={() => { edit(fix().value); field?.focus(); }}>{fix().label}</button>}</Show>
                </p>
              )}
            </Show>
          </div>

          <div class="actions desk-actions">
            <Show
              when={props.round && !dirty() && saved()}
              fallback={
                <Show when={props.round || dirty() || !waits(props.text)} fallback={<button type="button" class="primary" onClick={keep}>{t("soundsRight")}<Kbd keys="↵" typing={`${mod} ↵`} /></button>}>
                  <button type="submit" class={dirty() || !saved() ? "primary" : ""} disabled={busy() || !value() || Boolean(trouble()) || (!dirty() && Boolean(saved()))}>
                    {props.round || props.onward ? t("saveNext") : t("saveLive")}<Kbd keys="↵" typing={`${mod} ↵`} />
                  </button>
                </Show>
              }
            >
              <button type="button" class="primary" onClick={keep}>{t("soundsRight")}<Kbd keys="↵" typing={`${mod} ↵`} /></button>
              <button type="button" onClick={() => field?.focus()}>{t("changeIt")}<Kbd keys="E" /></button>
            </Show>
            <Show when={!props.round && waits(props.text) && !dirty()}>
              <button type="button" onClick={() => field?.focus()}>{t("changeIt")}<Kbd keys="E" /></button>
            </Show>
            <Show when={props.round}>
              <button type="button" class="plain" onClick={() => props.onDone("skipped", true)}>{t("skip")}<Kbd keys="S" typing={`${alt} ↓`} /></button>
            </Show>
            <Show when={dirty()}>
              <button type="button" class="plain" onClick={discard}>{t("discard")}</button>
            </Show>
          </div>
          <p class="live-note" data-state={dirty() ? "unsaved" : !saved() ? "missing" : props.text.live ? "live" : "waiting"}>
            {dirty() ? t("stateUnsaved") : saved() ? (props.text.live ? t("stateLive") : languageOf(props.project, locale())?.run ? t("stateWaiting") : t("stateNotLive")) : t("stateMissing", { language: props.text.parentValue ? parentName() : languageName(props.list.sourceLocale) })}
          </p>
        </form>

        <section class="suggest" aria-label={t("otherWordings")}>
          <Show
            when={suggestions()}
            fallback={
              <button type="button" class="link" disabled={asking()} onClick={() => void ask()}>
                {asking() ? t("asking") : t("showOther")}<Show when={!asking()}><Kbd keys="W" typing={`${alt} W`} /></Show>
              </button>
            }
          >
            {list => (
              <>
                <h3>{t("otherWordings")}</h3>
                <Show when={list().length} fallback={<p class="hint">{t("noOther")}</p>}>
                  <ol>
                    <For each={list()}>{(item, i) => (
                      <li>
                        <button type="button" aria-pressed={value() === item ? "true" : "false"} onClick={() => pick(item)}>
                          <Said kind={props.text.kind} value={item} count={count()} lang={locale()} /><Kbd keys={String(i() + 1)} typing={`${alt} ${i() + 1}`} />
                        </button>
                      </li>
                    )}</For>
                  </ol>
                </Show>
                <div class="wishes">
                  <For each={["wishShorter", "wishWarmer", "wishPlainer"] as const}>{wish => (
                    <button type="button" class="link" disabled={asking()} onClick={() => void ask(t(wish))}>{t(wish)}</button>
                  )}</For>
                </div>
              </>
            )}
          </Show>
          <Show when={askFailed()}><p class="trouble" role="alert">{askFailed()}</p></Show>
        </section>

        <footer class="desk-about">
          <Show when={originLine(props.text)}><p>{originLine(props.text)} <Show when={props.text.origin === "ai" && props.text.checkedAt}><button type="button" class="link" onClick={() => void checkText(props.project, locale(), [props.text], false)}>{t("unread")}</button></Show></p></Show>
          <details>
            <summary>{t("moreAbout")}<Icon name="down" size={12} /></summary>
            <Show when={versions().length}>
              <ol class="versions">
                <For each={versions()}>{version => (
                  <li>
                    <Said kind={props.text.kind} value={version.value} lang={locale()} />
                    <span>{version.who}{version.undone ? ` ${t("versionUndone")}` : ""}</span>
                    <Show when={version.value !== props.text.value} fallback={
                      <Show when={wasMissing()} fallback={<strong>{t("versionNow")}</strong>}><button type="button" class="link" onClick={() => void undoText(props.project, locale(), { ...props.text, value: null })}>{t("makeMissing")}</button></Show>
                    }>
                      <button type="button" class="link" onClick={() => { edit(version.value); field?.focus(); }}>{t("versionUse")}</button>
                    </Show>
                  </li>
                )}</For>
              </ol>
            </Show>
            <p class="for-developers">{t("keyIs")} <code>{props.text.key}</code></p>
          </details>
        </footer>
      </div>
    </article>
  );
}
