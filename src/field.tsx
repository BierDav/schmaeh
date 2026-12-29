/** Where a translation is typed, as the app will show it: marked samples stand for the values, and plurals are one field per form. */
import { createMemo, For, Show } from "solid-js";
import { compatible, placeholders, wellFormed } from "../packages/client/src/protocol";
import { fieldPieces, formPieces, joinPlural, pluralForms, splitPlural, templateSamples, withFormValues, withValues, type Piece, type Text } from "../shared/texts";
import { region, t, type Key } from "./i18n";
import { tn } from "./ui";

export type Trouble = { message: string; fix?: { label: string; value: string } };

/** Why a text can't be saved, and how to repair it. */
export function troubleWith(text: Text, value: string, locale: string): Trouble | undefined {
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
    const samples = templateSamples(text.source, locale);
    return {
      message: tn("valueLost", lost.length, { sample: new Intl.ListFormat(region()).format(lost.map(name => `“${samples.get(name)}”`)) }),
      fix: { label: t("valuePutBack"), value: [value.trimEnd(), ...lost.map(name => `{{ ${name} }}`)].join(" ") },
    };
  }
  if (extra.length) return { message: t("valueUnknown", { name: extra[0]! }) };
  return { message: t("bracesBroken") };
}

function Area(props: {
  pieces: Piece[]; label: string; lang: string; invalid?: boolean; describedby?: string; placeholder?: string; small?: boolean;
  onInput: (typed: string) => void; onKeyDown?: (event: KeyboardEvent) => void; ref?: (el: HTMLTextAreaElement) => void;
}) {
  const typed = createMemo(() => props.pieces.map(piece => piece.text).join(""));
  return (
    <div class={["area", { small: Boolean(props.small) }]}>
      {/* Behind the transparent textarea, so that values look like values while the text stays plain text. */}
      <div class="area-marks" aria-hidden="true">
        <For each={props.pieces} keyed={false}>{piece => <Show when={piece().name} fallback={<>{piece().text}</>}><mark>{piece().text}</mark></Show>}</For>
        {"\u200b"}
      </div>
      <textarea
        ref={el => props.ref?.(el)} rows={1} name="translation" lang={props.lang} value={typed()} aria-label={props.label} placeholder={props.placeholder}
        aria-invalid={props.invalid ? "true" : undefined} aria-describedby={props.describedby} autocomplete="off" autocapitalize="sentences"
        onInput={event => {
          const el = event.currentTarget, typed = el.value, rest = typed.length - el.selectionEnd;
          props.onInput(typed);
          // A placeholder typed out turns into its sample, and the cursor stays behind it.
          requestAnimationFrame(() => { if (el.value !== typed) el.setSelectionRange(el.value.length - rest, el.value.length - rest); });
        }}
        onKeyDown={event => props.onKeyDown?.(event)}
      />
    </div>
  );
}

const formName = (form: string) => {
  const known: Record<string, Key> = { "=0": "formNone", one: "formOne", other: "formOther" };
  if (known[form]) return t(known[form]);
  if (form.startsWith("=")) return t("formExact", { number: form.slice(1) });
  const named: Record<string, Key> = { zero: "formZero", two: "formTwo", few: "formFew", many: "formMany" };
  return t("formNamed", { form: named[form] ? t(named[form]) : form });
};

export function TextField(props: {
  text: Text; value: string; lang: string; sourceLang: string; invalid?: boolean; describedby?: string; placeholder?: string;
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
  const template = () => props.text.kind === "template";
  const pieces = (form: string, value: string) => formPieces(form, forms(), props.text.source, value, props.lang);
  return (
    <Show
      when={simple()}
      fallback={
        <Area
          ref={props.ref} pieces={template() ? fieldPieces(props.text.source, props.value, props.lang) : [{ text: props.value }]} label={t("translationLabel")} lang={props.lang}
          invalid={props.invalid} describedby={props.describedby} placeholder={props.placeholder} onKeyDown={props.onKeyDown}
          onInput={typed => props.onInput(template() ? withValues(props.text.source, typed, props.value, props.lang, props.sourceLang) : typed)}
        />
      }
    >
      <div class="plural" role="group" aria-label={t("translationLabel")}>
        <For each={forms()}>{(form, i) => (
          <label>
            <span>{formName(form)}</span>
            <Area
              ref={el => { if (i() === 0) props.ref?.(el); }} pieces={pieces(form, current()[form] ?? "")} label={formName(form)} lang={props.lang} small invalid={props.invalid}
              placeholder={pieces(form, source()!.forms[form] ?? source()!.forms.other ?? "").map(piece => piece.text).join("")} onKeyDown={props.onKeyDown}
              onInput={typed => write(form, withFormValues(form, forms(), props.text.source, typed, current()[form], props.lang))}
            />
          </label>
        )}</For>
      </div>
    </Show>
  );
}
