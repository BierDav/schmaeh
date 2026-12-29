import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { partName, placeOf, templateSamples, type Role, type Text } from "../shared/texts";
import { sceneFor, type SceneKind } from "../shared/scene";
import { t, type Key } from "./i18n";
import { Icon, Said, tn } from "./ui";
import { partTitle } from "./words";

const elementOf: Record<Role, string> = {
  title: "sk-title", subject: "sk-title", body: "sk-body", action: "sk-button", secondary: "sk-button quiet", label: "sk-label", placeholder: "sk-field",
  error: "sk-error", hint: "sk-hint", nav: "sk-nav", item: "sk-item",
};
const names: Record<SceneKind, Key> = {
  dialog: "sceneDialog", form: "sceneForm", list: "sceneList", nav: "partNavigation", mail: "sceneMail", push: "scenePush", alone: "sceneAlone",
};
export function sceneName(key: string, kind: SceneKind) {
  const [part, ...rest] = placeOf(key).split(".");
  return [...new Set([part && partTitle(part), ...rest.map(partName), t(names[kind])].filter(Boolean))].join(" / ");
}

export type SketchLine = Pick<Text, "key" | "kind" | "source"> & {
  role: Role; value: string; lang: string; missing?: boolean; /** Worth a look. */ odd?: boolean;
};

const writes = { ownedWrite: true };
const tight = ".sk-button, .sk-nav, .sk-field";

/** Controls here change only this drawing. In particular, test values never become glossary terms or drafts. */
export function SketchFrame(props: {
  kind: SceneKind; lines: SketchLine[]; context?: string; sourceLang?: string; lang: string; count?: number; current?: string; onOpen?: (key: string) => void;
  /** Draws the whole screen as it would be, not one line among its faded neighbours. */
  complete?: boolean;
  /** More controls for the drawing. */
  children?: JSX.Element;
}) {
  const [narrow, setNarrow] = createSignal(false, writes);
  const [values, setValues] = createSignal(new Map<string, string>(), writes);
  const [wrapped, setWrapped] = createSignal(0, writes);
  const fields = createMemo(() => [...new Map(props.lines.flatMap(line => line.kind === "template" ? [...templateSamples(line.source, line.lang)] : []))]);
  const rtl = createMemo(() => {
    const script = new Intl.Locale(props.lang).maximize().script;
    return script && ["Arab", "Hebr", "Thaa", "Nkoo", "Adlm", "Syrc"].includes(script);
  });
  let screen!: HTMLDivElement;
  // Measure the rendered labels, including changes to fonts, sample data and available space.
  createEffect(() => [props.lines, values(), props.count, narrow()], () => {
    const measure = () => {
      const wrapped = [...screen.querySelectorAll<HTMLElement>(tight)].filter(label => {
        const text = label.querySelector(".said");
        if (!text || !label.clientWidth) return false;
        const lines = [...text.getClientRects()];
        return label.scrollWidth > label.clientWidth + 1 || lines.some(rect => rect.top >= lines[0]!.bottom);
      });
      setWrapped(wrapped.length);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(screen);
    for (const label of screen.querySelectorAll(tight)) observer.observe(label);
    return () => observer.disconnect();
  });
  const here = (line: SketchLine) => line.key === props.current;
  const content = (line: SketchLine) => <Said kind={line.kind} value={line.value} count={props.count} values={values()} lang={line.lang} />;
  return (
    <figure class="sketch">
      <div class={["scene", `scene-${props.kind}`, { narrow: narrow(), complete: props.complete }]} ref={el => { screen = el; }} dir={rtl() ? "rtl" : "ltr"}>
        <For each={props.lines} keyed={line => line.key}>{item => (
          <Show when={props.onOpen && (props.complete || !here(item()))} fallback={
            <span class={["sk", elementOf[item().role], { here: here(item()), missing: item().missing }]}>{content(item())}</span>
          }>
            {/* The editor has a list of the same texts beside it, which is the way there by keyboard. */}
            <button type="button" tabindex={props.complete ? undefined : "-1"} aria-current={here(item()) ? "true" : undefined} class={["sk", elementOf[item().role], { here: here(item()), missing: item().missing, odd: item().odd }]} onClick={() => props.onOpen?.(item().key)}>{content(item())}</button>
          </Show>
        )}</For>
      </div>
      <Show when={wrapped()}>{amount => <p role="status" class="row-why">{tn("sceneWrap", amount())}</p>}</Show>
      <Show when={props.context} fallback={<figcaption>{props.kind === "alone" ? t("sketchAlone") : t("sketchCaption")}</figcaption>}>
        {note => <figcaption class="usage" lang={props.sourceLang} dir="auto">{note()}</figcaption>}
      </Show>
      <div class="sketch-tools">
        {props.children}
        <button type="button" class="plain" aria-pressed={narrow() ? "true" : "false"} onClick={() => setNarrow(!narrow())}><Icon name="phone" />{t("sceneNarrow")}</button>
        <Show when={fields().length}>
          <details class="more">
            <summary>{t("sceneValues")}<Icon name="down" size={12} /></summary>
            <div class="sketch-values">
              <For each={fields()} keyed={field => field[0]}>{field => (
                <label>{partName(field()[0])}
                  <input type="text" autocomplete="off" maxlength={160} placeholder={field()[1]} value={values().get(field()[0]) ?? ""}
                    onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); } }}
                    onInput={event => setValues(new Map(values()).set(field()[0], event.currentTarget.value))} />
                </label>
              )}</For>
              <button type="button" class="link" onClick={() => setValues(new Map())}>{t("sceneReset")}</button>
            </div>
          </details>
        </Show>
      </div>
    </figure>
  );
}

/** One text in its likely surroundings. [value] is what it says right now, saved or not. */
export function Sketch(props: {
  texts: readonly Text[]; text: Text; value: string; lang: string; sourceLang: string; parentLang: string; count?: number; onOpen?: (key: string) => void; children?: JSX.Element;
}) {
  // With an author's note, show the example itself instead of guessing at adjacent controls.
  const scene = createMemo(() => sceneFor(props.text.context ? [props.text] : props.texts, props.text));
  const lines = createMemo(() => scene().items.map(({ text, role }) => {
    const own = text.key === props.text.key ? props.value : text.value;
    return { ...text, role, value: own || text.parentValue || text.source, lang: own ? props.lang : text.parentValue ? props.parentLang : props.sourceLang, missing: !own };
  }));
  return <SketchFrame context={props.text.context} sourceLang={props.sourceLang} kind={scene().kind} lines={lines()} lang={props.lang} count={props.count} current={props.text.key} onOpen={props.onOpen}>{props.children}</SketchFrame>;
}
