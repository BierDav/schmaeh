/** One text: where it sits, what it says, why to look at it, and everything that can be done with it. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { placeholders } from "../packages/client/src/protocol";
import { needsLook, plain, pluralCounts, sampleValue, unseen, withValues, type Concern, type Text } from "../shared/texts";
import type { Change } from "../server/texts";
import { keepUnsent, languageOf, unsentText, type TextList } from "./data";
import { TextField, troubleWith } from "./field";
import { languageName, t } from "./i18n";
import { callAction, RequestError } from "./live";
import { problemText } from "./problems";
import { Sketch } from "./sketch";
import { checkText, saveText } from "./text-actions";
import { Icon, Kbd, mod, Said, when } from "./ui";

const writes = { ownedWrite: true };
/** Whoever saved with the keyboard goes on typing in the next text. */
let typing = false;
export type Outcome = "kept" | "changed" | "skipped";

/** One sentence on why a text is worth a look. */
export function reasonFor(concern: Concern): string {
  const { word = "", term = "", target = "" } = concern.detail;
  switch (concern.code) {
    case "formal": return t("whyFormal", { word });
    case "glossary": return t("whyGlossary", { term, target });
    case "long": return t("whyLong");
    case "english": return t("whyEnglish");
    case "ambiguous": return t("whyAmbiguous", { word });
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
  /** This round is for typing texts, so the field has the focus from the start. */
  writing?: boolean;
  onDone: (how: Outcome, advance: boolean) => void;
  onOpen?: (key: string) => void;
}) {
  const locale = () => props.list.voice.locale;
  const id = () => props.text.key;
  const draft = () => unsentText(props.project, locale(), id());
  const saved = () => props.text.value ?? "";
  const value = () => draft() ?? saved();
  const dirty = () => draft() !== undefined && draft() !== saved();
  /** What would be saved: typed sample values are the app's own values. */
  const ready = createMemo(() => withValues(props.text.kind, props.text.source, value()));
  const trouble = createMemo(() => troubleWith(props.text, ready()));
  const [busy, setBusy] = createSignal(false, writes);
  const [count, setCount] = createSignal(3, writes);
  const [suggestions, setSuggestions] = createSignal<string[] | undefined>(undefined, writes);
  const [asking, setAsking] = createSignal(false, writes);
  const [askFailed, setAskFailed] = createSignal("", writes);
  const [history, setHistory] = createSignal<Change[] | undefined>(undefined, writes);
  let field: HTMLTextAreaElement | undefined;

  const parentName = () => { const parent = props.list.voice.parentLocale; return languageOf(props.project, parent)?.name ?? languageName(parent); };
  const counts = createMemo(() => pluralCounts(props.text.source));
  const values = createMemo(() => (props.text.kind === "template" ? placeholders(props.text.source) : []));
  const shown = () => (trouble() && props.text.kind === "icu" ? saved() || props.text.source : ready());

  const edit = (next: string) => keepUnsent(props.project, locale(), id(), next === saved() ? undefined : next);

  async function save(advance: boolean) {
    if (busy() || !ready() || trouble()) return;
    setBusy(true);
    const ok = await saveText(props.project, props.list, props.text, ready());
    setBusy(false);
    if (!ok) return;
    typing = advance && document.activeElement === field;
    props.onDone("changed", advance);
  }

  function keep() {
    if (unseen(props.text)) void checkText(props.project, locale(), [props.text]);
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

  function insert(name: string) {
    if (!field) return;
    const token = `{{ ${name} }}`;
    const now = value(), at = field.selectionStart, end = field.selectionEnd;
    if (withValues("template", token, now).includes(token) && at === end) return field.focus();
    edit(now.slice(0, at) + token + now.slice(end));
    requestAnimationFrame(() => { field!.focus(); field!.setSelectionRange(at + token.length, at + token.length); });
  }

  const pick = (suggestion: string) => { edit(suggestion); if (!props.round) field?.focus(); };

  onSettled(() => {
    // Somebody who looks at a doubtful text will want alternatives; have them ready.
    if (props.round && needsLook(props.text)) void ask();
    const hasKeys = matchMedia("(hover: hover)").matches;
    if (typing || (props.writing && hasKeys)) field?.focus({ preventScroll: true });
    typing = false;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]")) return;
      const typing = (event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]");
      if (typing) return;
      const key = event.key.toLowerCase();
      if (key === "e") { event.preventDefault(); field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); return; }
      if (key === "o") { event.preventDefault(); void ask(); return; }
      const choice = suggestions()?.[Number(key) - 1];
      if (choice) { event.preventDefault(); pick(choice); return; }
      if (!props.round) return;
      if (event.key === "Enter" && !(event.target as Element).closest("button, a, summary")) {
        event.preventDefault();
        if (dirty()) void save(true); else if (saved()) keep();
      } else if (key === "s" || event.key === "ArrowRight") { event.preventDefault(); props.onDone("skipped", true); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function fieldKeys(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      // With nothing typed there is nothing to save, so the same keys go on.
      if (props.round && !value() && !saved()) { typing = true; props.onDone("skipped", true); } else void save(true);
    }
    else if (event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(false); }
    else if (event.key === "Escape") { event.stopPropagation(); (event.currentTarget as HTMLElement).blur(); }
  }

  return (
    <article class="desk" data-round={props.round ? "" : undefined} aria-label={plain(props.text.kind, props.text.source)}>
      <div class="desk-stage">
        <Sketch
          texts={props.list.texts} text={props.text} value={shown()} count={count()} lang={locale()} sourceLang={props.list.sourceLocale}
          onOpen={props.onOpen}
        />
        <Show when={counts().length}>
          <div class="counts" role="radiogroup" aria-label={t("tryNumber")}>
            <span>{t("tryNumber")}</span>
            <For each={counts()}>{number => (
              <button type="button" role="radio" aria-checked={count() === number ? "true" : "false"} onClick={() => setCount(number)}>{number}</button>
            )}</For>
          </div>
        </Show>
      </div>

      <div class="desk-work">
        <Show when={needsLook(props.text)}>
          <div class="why">
            <Show
              when={props.text.concern}
              fallback={
                <>
                  <p>{t("whyRejected")}</p>
                  <blockquote lang={locale()}>{props.text.rejected}</blockquote>
                  <button type="button" class="link" onClick={() => { edit(props.text.rejected ?? ""); field?.focus(); }}>{t("startFromAi")}</button>
                </>
              }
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

        <form onSubmit={event => { event.preventDefault(); void save(Boolean(props.round)); }}>
          <TextField
            ref={el => { field = el; }} text={props.text} value={value()} lang={locale()} invalid={Boolean(trouble())} describedby="desk-help"
            placeholder={t("writeIn", { language: props.list.voice.name })} onInput={edit} onKeyDown={fieldKeys}
          />
          <div id="desk-help" class="desk-help">
            <Show
              when={trouble()}
              fallback={
                <Show when={values().length} fallback={<Show when={props.text.source.includes("#") && counts().length}><p>{t("pluralHint")}</p></Show>}>
                  <p class="values">{t("valuesHint")} <For each={values()}>{name => <button type="button" title={name} onClick={() => insert(name)}>{sampleValue(name)}</button>}</For></p>
                </Show>
              }
            >
              {problem => (
                <p class="trouble" role="alert">
                  {problem().message}{" "}
                  <Show when={problem().fix}>{fix => <button type="button" class="link" onClick={() => edit(fix().value)}>{fix().label}</button>}</Show>
                </p>
              )}
            </Show>
          </div>

          <div class="actions desk-actions">
            <Show
              when={props.round && !dirty() && saved()}
              fallback={
                <Show when={props.round || dirty() || !unseen(props.text)} fallback={<button type="button" class="primary" onClick={keep}>{t("soundsRight")}</button>}>
                  <button type="submit" class={dirty() || !saved() ? "primary" : ""} disabled={busy() || !value() || Boolean(trouble()) || (!dirty() && Boolean(saved()))}>
                    {props.round ? t("saveNext") : t("saveLive")}<Kbd keys={props.writing && !value() ? "" : `${mod} ↵`} />
                  </button>
                </Show>
              }
            >
              <button type="button" class="primary" onClick={keep}>{t("soundsRight")}<Kbd keys="↵" /></button>
              <button type="button" onClick={() => field?.focus()}>{t("changeIt")}<Kbd keys="E" /></button>
            </Show>
            <Show when={!props.round && unseen(props.text) && !dirty()}>
              <button type="button" onClick={() => field?.focus()}>{t("changeIt")}<Kbd keys="E" /></button>
            </Show>
            <Show when={props.round}>
              <button type="button" class="plain" onClick={() => props.onDone("skipped", true)}>{t("skip")}<Kbd keys={props.writing ? value() ? "" : `${mod} ↵` : "S"} /></button>
            </Show>
            <Show when={dirty()}>
              <button type="button" class="plain" onClick={() => edit(saved())}>{t("discard")}</button>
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
                {asking() ? t("asking") : t("showOther")}<Show when={!asking()}><Kbd keys="O" /></Show>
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
                          <Said kind={props.text.kind} value={item} count={count()} lang={locale()} /><Kbd keys={String(i() + 1)} />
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
          <Show when={originLine(props.text)}><p>{originLine(props.text)}</p></Show>
          <details>
            <summary>{t("moreAbout")}<Icon name="down" size={12} /></summary>
            <Show when={history()?.length}>
              <ol class="versions">
                <For each={history()}>{change => (
                  <li data-undone={change.undone ? "" : undefined}>
                    <Said kind={props.text.kind} value={change.value} lang={locale()} />
                    <span>{change.origin === "ai" ? t("versionAi", { when: when(change.at) }) : t("versionBy", { name: change.author ?? t("someone"), when: when(change.at) })}{change.undone ? ` ${t("versionUndone")}` : ""}</span>
                    <Show when={!change.undone && change.before && change === history()?.find(item => !item.undone)}>
                      <button type="button" class="link" onClick={() => edit(change.before!)}>{t("versionBefore", { text: plain(props.text.kind, change.before!) })}</button>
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
