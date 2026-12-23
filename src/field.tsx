/** Where a translation is typed. Values the app fills in are marked, and plurals are one field per form. */
import { createMemo, For, Show } from "solid-js";
import { compatible, placeholders, wellFormed } from "../packages/client/src/protocol";
import { joinPlural, pluralForms, sampleValue, splitPlural, type Text } from "../shared/texts";
import { t, type Key } from "./i18n";

export type Trouble = { message: string; fix?: { label: string; value: string } };

/** Why a text can't be saved, and how to repair it. */
export function troubleWith(text: Text, value: string): Trouble | undefined {
  if (!value) return undefined;
  if (!wellFormed(value)) return { message: t("brokenCharacter") };
  const entry = text.kind === "icu" ? { kind: "icu" as const, source: text.source, args: text.args ?? [] } : { kind: text.kind, source: text.source };
  // A plain boolean: as a type guard it would rule out every string after this line.
  const fits: boolean = compatible(entry, value);
  if (fits) return undefined;
  if (text.kind === "icu") return { message: splitPlural(text.source) ? t("pluralBroken") : t("patternBroken") };
  const expected = placeholders(text.source);
  const found = placeholders(value);
  const lost = expected.filter(name => !found.includes(name));
  const extra = found.filter(name => !expected.includes(name));
  if (lost.length) {
    const name = lost[0]!;
    return { message: t("valueLost", { sample: sampleValue(name) }), fix: { label: t("valuePutBack"), value: `${value.trimEnd()} {{ ${name} }}` } };
  }
  if (extra.length) return { message: t("valueUnknown", { name: extra[0]! }) };
  return { message: t("bracesBroken") };
}

const tokens = /(\{\{\s*\w+\s*\}\}|#|\{\w+\})/;

function Area(props: {
  value: string; label: string; lang: string; marks: boolean; invalid?: boolean; describedby?: string; placeholder?: string; small?: boolean;
  onInput: (value: string) => void; onKeyDown?: (event: KeyboardEvent) => void; ref?: (el: HTMLTextAreaElement) => void;
}) {
  return (
    <div class={["area", { small: Boolean(props.small) }]}>
      {/* Behind the transparent textarea, so that values look like values while the text stays plain text. */}
      <div class="area-marks" aria-hidden="true">
        <Show when={props.marks} fallback={<>{props.value}</>}>
          <For each={props.value.split(tokens)} keyed={false}>{(part, i) => (i % 2 ? <mark>{part()}</mark> : <>{part()}</>)}</For>
        </Show>
        {"\u200b"}
      </div>
      <textarea
        ref={el => props.ref?.(el)} rows={1} name="translation" lang={props.lang} value={props.value} aria-label={props.label} placeholder={props.placeholder}
        aria-invalid={props.invalid ? "true" : undefined} aria-describedby={props.describedby} autocomplete="off" autocapitalize="sentences"
        onInput={event => props.onInput(event.currentTarget.value)} onKeyDown={event => props.onKeyDown?.(event)}
      />
    </div>
  );
}

const formName = (form: string) => {
  const known: Record<string, Key> = { "=0": "formNone", one: "formOne", other: "formOther" };
  return known[form] ? t(known[form]) : form.startsWith("=") ? t("formExact", { number: form.slice(1) }) : t("formNamed", { form });
};

export function TextField(props: {
  text: Text; value: string; lang: string; invalid?: boolean; describedby?: string; placeholder?: string;
  onInput: (value: string) => void; onKeyDown?: (event: KeyboardEvent) => void; ref?: (el: HTMLTextAreaElement) => void;
}) {
  const source = createMemo(() => (props.text.kind === "icu" ? splitPlural(props.text.source) : null));
  const forms = createMemo(() => pluralForms(props.text.source, props.lang));
  const current = createMemo(() => splitPlural(props.value)?.forms ?? {});
  const write = (form: string, value: string) => {
    const next: Record<string, string> = {};
    for (const name of forms()) next[name] = name === form ? value : current()[name] ?? "";
    props.onInput(Object.values(next).some(Boolean) ? joinPlural(source()!.arg, next) : "");
  };
  // A text that isn't a simple plural any more can only be repaired as it is.
  const simple = () => source() && (!props.value || splitPlural(props.value));
  return (
    <Show
      when={simple()}
      fallback={
        <Area
          ref={props.ref} value={props.value} label={t("translationLabel")} lang={props.lang} marks={props.text.kind !== "text"} invalid={props.invalid}
          describedby={props.describedby} placeholder={props.placeholder} onInput={props.onInput} onKeyDown={props.onKeyDown}
        />
      }
    >
      <div class="plural" role="group" aria-label={t("translationLabel")}>
        <For each={forms()}>{(form, i) => (
          <label>
            <span>{formName(form)}</span>
            <Area
              ref={el => { if (i() === 0) props.ref?.(el); }} value={current()[form] ?? ""} label={formName(form)} lang={props.lang} marks small invalid={props.invalid}
              placeholder={splitPlural(props.text.source)?.forms[form] ?? splitPlural(props.text.source)?.forms.other}
              onInput={value => write(form, value)} onKeyDown={props.onKeyDown}
            />
          </label>
        )}</For>
      </div>
    </Show>
  );
}
