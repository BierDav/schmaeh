/** A voice tried on whole screens of the app. One answer from AI has them all, so comparing them asks for nothing more. */
import { createMemo, createSignal, For, Show } from "solid-js";
import type { Preview, Sample } from "../server/texts";
import { plain, type Text } from "../shared/texts";
import { reasonFor } from "./desk";
import { languageName, t } from "./i18n";
import { sceneName, SketchFrame } from "./sketch";
import { Icon, Said, tn } from "./ui";

const writes = { ownedWrite: true };
type View = "new" | "old" | "source";
type Screen = Preview["screens"][number];

const isOdd = (text: Sample) => !text.then || Boolean(text.concern);
/** The text of a screen that says most about the voice. */
const telling = ({ focus, items }: Screen) =>
  (items.find(item => isOdd(item.text)) ?? items.find(item => item.text.key === focus && item.text.then !== item.text.now) ?? items.find(item => item.text.then !== item.text.now))?.text.key ?? focus;

export function TrialScreens(props: {
  result: Preview; lang: string; parent: string; texts: Text[]; busy: boolean;
  /** What the new wording and the one it is compared with are called. */
  newName: string; oldName: string;
  onChoose: (key: string) => Promise<void>; onOther: () => Promise<void>;
}) {
  const [key, setKey] = createSignal("", writes);
  const [view, setView] = createSignal<View>("new", writes);
  const [count, setCount] = createSignal(3, writes);
  const [finding, setFinding] = createSignal(false, writes);
  const [query, setQuery] = createSignal("", writes);
  let opener: HTMLButtonElement | undefined;

  const screens = () => props.result.screens;
  const screenOf = (id: string) => screens().findIndex(screen => screen.items.some(item => item.text.key === id));
  const index = () => Math.max(0, screenOf(key()));
  const screen = () => screens()[index()]!;
  const current = () => screen().items.find(item => item.text.key === key())?.text ?? screen().items.find(item => item.text.key === telling(screen()))!.text;

  const hasOld = createMemo(() => screens().some(item => item.items.some(({ text }) => text.now)));
  const views = (): [View, string][] => [["new", props.newName], ...(hasOld() ? [["old", props.oldName] as [View, string]] : []), ["source", languageName(props.result.sourceLocale)]];
  // Coming from a language to one without anything to compare it with.
  const seen = () => (view() === "old" && !hasOld() ? "new" : view());
  const oldLang = () => (props.result.own ? props.lang : props.parent || props.result.sourceLocale);
  const wording = (text: Sample, which: View): [value: string | null, lang: string] =>
    which === "source" ? [text.source, props.result.sourceLocale] : which === "old" ? [text.now, oldLang()] : [text.then, props.lang];
  const lines = createMemo(() => screen().items.map(({ text, role }) => {
    const [value, lang] = wording(text, seen()), [old, before] = wording(text, "old");
    return {
      ...text, role, value: value || old || text.source, lang: value ? lang : old ? before : props.result.sourceLocale,
      missing: seen() === "new" && !text.then, odd: seen() === "new" && isOdd(text),
    };
  }));
  const plural = () => screen().items.some(({ text }) => text.kind === "icu" && /,\s*(plural|selectordinal)\s*,/.test(text.source));

  const move = (offset: number) => setKey(telling(screens()[(index() + offset + screens().length) % screens().length]!));
  const odd = createMemo(() => screens().flatMap(item => item.items.filter(({ text }) => isOdd(text)).map(({ text }) => text.key)));
  /** The next one worth a look, and after the last one the first again. */
  const nextOdd = () => { setView("new"); setKey(odd()[(odd().indexOf(current().key) + 1) % odd().length]!); };

  const matches = createMemo(() => {
    if (!finding()) return [];
    const words = query().toLowerCase().split(/\s+/).filter(Boolean);
    // Somebody who types a word means what the app says, and only then a key.
    const said: Text[] = [], keyed: Text[] = [];
    for (const text of props.texts) {
      const row = `${plain(text.kind, text.source, 3, props.result.sourceLocale)} ${text.value ? plain(text.kind, text.value, 3, props.lang) : ""}`.toLowerCase(), named = `${text.key.toLowerCase()} ${row}`;
      if (words.every(word => row.includes(word))) said.push(text);
      else if (words.every(word => named.includes(word))) keyed.push(text);
    }
    return [...said, ...keyed].slice(0, 30);
  });
  const close = () => { setFinding(false); setQuery(""); opener?.focus({ preventScroll: true }); };
  async function choose(id: string) {
    close();
    // The screen that is there stays until AI has answered.
    if (screenOf(id) < 0) await props.onChoose(id);
    if (screenOf(id) < 0) return;
    setView("new");
    setKey(id);
  }
  async function other() {
    close();
    await props.onOther();
    setKey("");
    setView("new");
  }

  return (
    <section class="trial" aria-label={t("scenePreview")}>
      <div class="trial-heading">
        <h3 aria-live="polite">{sceneName(screen().focus, screen().kind)}</h3>
        <Show when={screens().length > 1}>
          <div class="trial-paging">
            <button type="button" class="plain" aria-label={t("scenePrevious")} onClick={() => move(-1)}><Icon name="back" /></button>
            <span>{index() + 1} / {screens().length}</span>
            <button type="button" class="plain" aria-label={t("sceneNext")} onClick={() => move(1)}><Icon name="chevron" /></button>
          </div>
        </Show>
      </div>
      <div class="trial-switch" role="group" aria-label={t("sceneWording")}>
        <For each={views()} keyed={item => item[0]}>{item => <button type="button" aria-pressed={seen() === item()[0] ? "true" : "false"} onClick={() => setView(item()[0])}>{item()[1]}</button>}</For>
      </div>
      <SketchFrame complete kind={screen().kind} lines={lines()} lang={wording(current(), seen())[1]} count={count()} current={current().key} onOpen={setKey}>
        <Show when={plural()}>
          <label class="trial-count">{t("tryNumber")}<input type="number" value={count()} onInput={event => {
            const n = event.currentTarget.valueAsNumber;
            if (Number.isSafeInteger(n)) setCount(n);
          }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); } }} /></label>
        </Show>
      </SketchFrame>
      <div class="trial-text" aria-live="polite">
        <Show when={!current().then}><p class="row-why">{t("sceneMissing")}</p></Show>
        <Show when={current().concern}>{concern => <p class="row-why">{reasonFor(concern())}</p>}</Show>
        <dl>
          <For each={views().filter(([id]) => id !== seen() && wording(current(), id)[0])} keyed={item => item[0]}>{item => {
            const said = () => wording(current(), item()[0]);
            return (
              <div>
                <dt>{item()[1]}</dt>
                <dd><Show when={said()[0] !== (wording(current(), seen())[0] ?? "")} fallback={<span class="hint">{t("sceneSame")}</span>}><Said kind={current().kind} value={said()[0]!} lang={said()[1]} count={count()} /></Show></dd>
              </div>
            );
          }}</For>
        </dl>
        <Show when={current().kept}><p class="hint">{t("sceneKept")}</p></Show>
      </div>
      <Show when={odd().length > 1 || (odd().length && !isOdd(current()))}>
        <button type="button" class="link trial-odd" onClick={nextOdd}><i class="mark" data-state="look" />{tn("lookTitle", odd().length)}</button>
      </Show>
      <div class="trial-links">
        <Show when={props.texts.length}>
          <button type="button" class="link" ref={el => { opener = el; }} aria-expanded={finding() ? "true" : "false"} disabled={props.busy} onClick={() => (finding() ? close() : setFinding(true))}>
            <Icon name="search" size={14} />{t("sceneFind")}
          </button>
        </Show>
        <button type="button" class="link" disabled={props.busy} onClick={() => void other()}>{t("tryOther")}</button>
      </div>
      <Show when={finding()}>
        <div class="trial-find" onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
        }}>
          <input type="search" aria-label={t("sceneSearch")} placeholder={t("sceneSearch")} autocomplete="off" ref={el => queueMicrotask(() => el.focus())}
            value={query()} onInput={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
              if (event.key !== "Enter" || event.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              const first = matches()[0];
              if (first && !props.busy) void choose(first.key);
            }} />
          <ul>
            <For each={matches()} fallback={<li class="hint">{t("nothingFound", { query: query() })}</li>}>{text => (
              <li><button type="button" class="plain" disabled={props.busy} onClick={() => void choose(text.key)}>
                <Said kind={text.kind} value={text.source} lang={props.result.sourceLocale} />
                <span class="hint">{text.key}</span>
              </button></li>
            )}</For>
          </ul>
        </div>
      </Show>
    </section>
  );
}
