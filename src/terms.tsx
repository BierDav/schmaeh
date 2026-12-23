/** The words a voice insists on, as pairs somebody fills in. */
import { For, Show } from "solid-js";
import { t } from "./i18n";
import { Icon } from "./ui";

export type Term = { from: string; to: string };
/** There is always an empty line to write in. */
export const termsOf = (glossary: Record<string, string>): Term[] => [...Object.entries(glossary).map(([from, to]) => ({ from, to })), { from: "", to: "" }];
export const glossaryOf = (terms: Term[]) => Object.fromEntries(terms.filter(term => term.from.trim() && term.to.trim()).map(term => [term.from.trim(), term.to.trim()]));

export function Terms(props: { terms: Term[]; onChange: (terms: Term[]) => void }) {
  function edit(index: number, change: Partial<Term>) {
    const next = props.terms.map((term, i) => (i === index ? { ...term, ...change } : term));
    props.onChange(next.at(-1)!.from || next.at(-1)!.to ? [...next, { from: "", to: "" }] : next);
  }
  return (
    <fieldset class="terms">
      <legend>{t("terms")}</legend>
      <p class="hint">{t("termsHint")}</p>
      <For each={props.terms} keyed={false}>{(term, i) => (
        <div class="term">
          <input aria-label={t("termFrom", { number: i + 1 })} placeholder={i === 0 ? "basket" : ""} value={term().from} onInput={event => edit(i, { from: event.currentTarget.value })} autocomplete="off" />
          <span aria-hidden="true">{t("termIs")}</span>
          <input aria-label={t("termTo", { number: i + 1 })} placeholder={i === 0 ? "Korb" : ""} value={term().to} onInput={event => edit(i, { to: event.currentTarget.value })} autocomplete="off" />
          <Show when={i < props.terms.length - 1} fallback={<span />}>
            <button type="button" class="plain" aria-label={t("removeTerm", { term: term().from })} onClick={() => props.onChange(props.terms.filter((_, index) => index !== i))}><Icon name="close" size={12} /></button>
          </Show>
        </div>
      )}</For>
    </fieldset>
  );
}
