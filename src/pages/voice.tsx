/** How AI should sound in one language, tried on real texts before anything goes live. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { plain, readable } from "../../shared/texts";
import type { Preview, Sample } from "../../server/texts";
import { keepVoice, languageOf, loadTexts, loadWorkspace, projectOf, refreshWorkspace, textsError, textsOf, unsentVoice } from "../data";
import { t } from "../i18n";
import { localeFor, suggestions, type Suggestion } from "../languages";
import { callAction, pushToast, RequestError } from "../live";
import { problemText } from "../problems";
import { go, projectUrl, textsUrl } from "../router";
import { sayError } from "../text-actions";
import { Failed, Icon, projectName, Said, Sign, tn, Waiting } from "../ui";
import { LanguageHead } from "./place";
import { stopping } from "./today";

const writes = { ownedWrite: true };
type Term = { from: string; to: string };

/** Marks the words that differ, because that is what people compare. */
function Changed(props: { before: string | null; after: string; lang: string; kind: Sample["kind"] }) {
  const letters = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const old = createMemo(() => new Set(plain(props.kind, props.before ?? "").split(/\s+/).map(letters)));
  const words = createMemo(() => readable(props.kind, props.after).flatMap(piece => piece.text.split(/(\s+)/)));
  return (
    <span class="said" lang={props.lang}>
      <For each={words()} keyed={false}>{word => (
        <Show when={props.before !== null && letters(word()) && !old().has(letters(word()))} fallback={<>{word()}</>}><mark>{word()}</mark></Show>
      )}</For>
    </span>
  );
}

function VoiceForm(props: { project: string; locale?: string; start: { name: string; parentLocale: string; instructions: string; glossary: Record<string, string> } }) {
  const project = () => projectOf(props.project);
  const language = () => (props.locale ? languageOf(props.project, props.locale) : undefined);
  const termsOf = (glossary: Record<string, string>): Term[] => [...Object.entries(glossary).map(([from, to]) => ({ from, to })), { from: "", to: "" }];
  // Continues where somebody left off without saving.
  const first = unsentVoice(props.project, props.locale ?? "") ?? { ...props.start, tag: "" };
  const [name, setName] = createSignal(first.name, writes);
  const [picked, setPicked] = createSignal<Pick<Suggestion, "name" | "locale"> | undefined>(first.tag ? { name: first.name.trim(), locale: first.tag } : undefined, writes);
  const [parent, setParent] = createSignal(first.parentLocale, writes);
  const [instructions, setInstructions] = createSignal(first.instructions, writes);
  const [terms, setTerms] = createSignal<Term[]>(termsOf(first.glossary), writes);
  const [preview, setPreview] = createSignal<Preview | undefined>(undefined, writes);
  const [trying, setTrying] = createSignal(false, writes);
  const [failed, setFailed] = createSignal("", writes);
  const [skip, setSkip] = createSignal(0, writes);
  const [saving, setSaving] = createSignal(false, writes);

  const taken = () => project()?.languages.map(item => item.locale) ?? [];
  const locale = () => props.locale ?? (picked()?.name === name().trim() ? picked()!.locale : localeFor(name(), parent()));
  const clash = () => !props.locale && taken().includes(locale());
  const glossary = () => Object.fromEntries(terms().filter(term => term.from.trim() && term.to.trim()).map(term => [term.from.trim(), term.to.trim()]));
  const voice = () => ({ name: name().trim() || locale(), parentLocale: parent(), instructions: instructions().trim(), glossary: glossary() });
  const voiceChanged = () => instructions().trim() !== props.start.instructions || JSON.stringify(glossary()) !== JSON.stringify(props.start.glossary) || parent() !== props.start.parentLocale;
  const changed = () => voiceChanged() || name().trim() !== props.start.name;

  let added = false;
  createEffect(
    () => (changed() ? { tag: picked()?.name === name().trim() ? picked()!.locale : "", name: name(), parentLocale: parent(), instructions: instructions(), glossary: glossary() } : undefined),
    voice => { if (!added) keepVoice(props.project, props.locale ?? "", voice); },
  );
  function discard() {
    setPicked(undefined);
    setName(props.start.name);
    setParent(props.start.parentLocale);
    setInstructions(props.start.instructions);
    setTerms(termsOf(props.start.glossary));
    setPreview(undefined);
  }

  /** What AI could do with the new voice right away. */
  const offer = (): "rewrite" | "write" | "" => (!voiceChanged() || language()?.run ? "" : language()?.byAi ? "rewrite" : language()?.missing ? "write" : "");

  function editTerm(index: number, change: Partial<Term>) {
    setTerms(all => {
      const next = all.map((term, i) => (i === index ? { ...term, ...change } : term));
      // There is always an empty line to write in.
      return next.at(-1)!.from || next.at(-1)!.to ? [...next, { from: "", to: "" }] : next;
    });
  }
  function choose(item: Suggestion) {
    setPicked(item);
    setName(item.name);
    setParent(item.parentLocale);
    setInstructions(item.instructions);
  }

  async function hear(next = skip()) {
    if (trying() || !locale()) return;
    setTrying(true);
    setFailed("");
    setSkip(next);
    try {
      setPreview(await callAction("languages.preview", { project: props.project, locale: locale(), ...voice(), skip: next }) as Preview);
    } catch (cause) {
      setFailed(cause instanceof RequestError && cause.problem ? problemText(cause.problem).what : cause instanceof Error ? cause.message : t("unexpectedError"));
    } finally { setTrying(false); }
  }

  async function save(how: "write" | "rewrite" | "only") {
    if (saving() || !locale() || clash()) return;
    setSaving(true);
    const target = { project: props.project, locale: locale() };
    try {
      await callAction("languages.describe", { ...target, ...voice() });
      added = !props.locale;
      keepVoice(props.project, props.locale ?? "", undefined);
      if (how === "write") await callAction("languages.translate", target);
      if (how === "rewrite") await callAction("languages.rewrite", target);
      await loadWorkspace();
      setTimeout(refreshWorkspace, 400);
      void loadTexts(target.project, target.locale);
      pushToast(how === "only" ? t("voiceSaved") : how === "rewrite" ? tn("rewriteStarted", (voiceChanged() ? language()?.byAi : language()?.oldVoice) ?? 0) : tn("aiStarted", props.locale ? language()?.missing ?? 0 : project()?.texts ?? 0), "success", how === "only" ? undefined : stopping([target]));
      if (!props.locale) go(textsUrl(target.project, target.locale));
      else if (how !== "only") go(projectUrl(target.project));
    } catch (cause) { sayError(cause); } finally { setSaving(false); }
  }

  return (
    <div class="voice">
      <form class="voice-form" onSubmit={event => { event.preventDefault(); void save(props.locale ? "only" : "write"); }} onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void hear(); } }}>
        <Show when={!props.locale}>
          <div class="picks">
            <p class="label">{t("pickLanguage")}</p>
            <div class="chips"><For each={suggestions(taken())}>{item => <button type="button" class="chip" aria-pressed={picked()?.locale === item.locale && name() === item.name ? "true" : "false"} onClick={() => choose(item)}>{item.name}</button>}</For></div>
          </div>
        </Show>
        <div class="pair">
          <label>{props.locale ? t("nameLabel") : t("nameLabelNew")}<input value={name()} onInput={event => setName(event.currentTarget.value)} placeholder={t("namePlaceholder")} required autocomplete="off" /></label>
          <label>{t("basedOn")}
            <select value={parent()} onChange={event => setParent(event.currentTarget.value)}>
              <option value="">{t("basedOnNothing")}</option>
              <For each={(project()?.languages ?? []).filter(item => item.locale !== props.locale)}>{item => <option value={item.locale} selected={parent() === item.locale}>{item.name}</option>}</For>
            </select>
          </label>
        </div>
        <p class="hint">{parent() ? t("basedOnHint", { parent: languageOf(props.project, parent())?.name ?? parent() }) : t("basedOnNothingHint")}</p>
        <Show when={clash()}><p class="trouble" role="alert">{t("languageExists", { name: name() })}</p></Show>
        <label>{t("howItSounds")}
          <textarea rows={5} value={instructions()} onInput={event => setInstructions(event.currentTarget.value)} placeholder={t("howItSoundsPlaceholder")} />
        </label>
        <fieldset class="terms">
          <legend>{t("terms")}</legend>
          <p class="hint">{t("termsHint")}</p>
          <For each={terms()} keyed={false}>{(term, i) => (
            <div class="term">
              <input aria-label={t("termFrom", { number: i + 1 })} placeholder={i === 0 ? "basket" : ""} value={term().from} onInput={event => editTerm(i, { from: event.currentTarget.value })} autocomplete="off" />
              <span aria-hidden="true">{t("termIs")}</span>
              <input aria-label={t("termTo", { number: i + 1 })} placeholder={i === 0 ? "Korb" : ""} value={term().to} onInput={event => editTerm(i, { to: event.currentTarget.value })} autocomplete="off" />
              <Show when={i < terms().length - 1} fallback={<span />}>
                <button type="button" class="plain" aria-label={t("removeTerm", { term: term().from })} onClick={() => setTerms(all => all.filter((_, index) => index !== i))}><Icon name="close" size={12} /></button>
              </Show>
            </div>
          )}</For>
        </fieldset>

        <div class="voice-save">
          <Show
            when={props.locale}
            fallback={
              <>
                <button type="submit" class="primary" disabled={saving() || !locale() || clash()}>{name().trim() ? tn("addAndWrite", project()?.texts ?? 0, { name: name().trim() }) : t("addLanguage")}</button>
                <button type="button" disabled={saving() || !locale() || clash()} onClick={() => void save("only")}>{t("addOnly")}</button>
                <p class="hint">{t("addHint", { project: projectName(props.project) })}</p>
                <Show when={changed()}><p class="not-saved">{t("languageNotSaved")} <button type="button" class="link" onClick={discard}>{t("startOver")}</button></p></Show>
              </>
            }
          >
            <Show when={offer()}>
              <button type="button" class="primary" disabled={saving()} onClick={() => void save(offer() as "rewrite")}>{offer() === "rewrite" ? tn("saveAndRewrite", language()!.byAi) : tn("saveAndWrite", language()!.missing)}</button>
            </Show>
            <button type="submit" class={offer() ? "" : "primary"} disabled={saving() || !changed()}>{offer() === "rewrite" ? t("saveForNew") : offer() ? t("saveOnly") : t("saveVoice")}</button>
            <p class="hint">
              {!changed() ? t("voiceUnchanged") : offer() === "rewrite" ? t("rewriteAll") : offer() ? t("writeAll") : t("saveForNewHint")}
              {voiceChanged() && language()?.byPeople ? ` ${tn("peopleStay", language()!.byPeople)}` : ""}
            </p>
            <Show when={changed()}><p class="not-saved">{t("voiceNotSaved")} <button type="button" class="link" onClick={discard}>{t("discard")}</button></p></Show>
            <Show when={!voiceChanged() && !language()?.run && language()?.oldVoice}>
              {amount => <p class="old-voice"><span>{tn("oldVoice", amount())}</span> <button type="button" class="link" disabled={saving()} onClick={() => void save("rewrite")}>{t("rewriteThem")}</button></p>}
            </Show>
          </Show>
        </div>
      </form>

      <section class="voice-try" aria-label={t("tryTitle")}>
        <header>
          <h2>{t("tryTitle")}</h2>
          <button type="button" disabled={trying() || !locale() || !project()?.texts} onClick={() => void hear()}>{trying() ? t("trying") : preview() ? t("tryAgainVoice") : t("tryIt")}</button>
        </header>
        <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
        <Show when={preview()} fallback={<Show when={trying()} fallback={<p class="hint">{project()?.texts ? t("tryText") : t("tryNoTexts")}</p>}><Waiting lines={6} /></Show>}>
          {result => (
            <div data-stale={trying() ? "" : undefined}>
              <Show when={result().samples.some(item => item.now) && result().same}>
                {same => <p class="try-same">{result().samples.some(item => item.then !== null && item.then !== item.now) ? tn("trySame", same()) : t("tryAllSame")}</p>}
              </Show>
              <div class="try-names" aria-hidden="true"><span>{!result().samples.some(item => item.now) ? t("english") : result().own ? t("now") : languageOf(props.project, parent())?.name ?? t("now")}</span><span>{t("then")}</span></div>
              <ol class="tries">
                <For each={result().samples}>{sample => (
                  <li>
                    <p><Said kind={sample.kind} value={sample.now ?? sample.source} lang={sample.now ? locale() : "en"} /></p>
                    <p>{sample.then ? <Changed before={sample.now} after={sample.then} kind={sample.kind} lang={locale()} /> : <span class="hint">{t("tryRejected")}</span>}</p>
                  </li>
                )}</For>
              </ol>
              <button type="button" class="link" disabled={trying()} onClick={() => void hear(skip() + 1)}>{t("tryOther")}</button>
            </div>
          )}
        </Show>
      </section>
    </div>
  );
}

export function VoicePage(props: { project: string; locale: string }) {
  createEffect(() => [props.project, props.locale] as const, ([project, locale]) => { if (!textsOf(project, locale)) void loadTexts(project, locale); });
  const list = () => textsOf(props.project, props.locale);
  return (
    <div class="voiced">
      <LanguageHead project={props.project} locale={props.locale} />
      <div class="page wide">
      <Show when={list()} fallback={<Show when={textsError(props.project, props.locale)} fallback={<Waiting />}><Failed what={textsError(props.project, props.locale)} retry={() => void loadTexts(props.project, props.locale)} /></Show>}>
        {/* A new form when what is saved changes, so that "unchanged" is true again after saving. */}
        <Show when={JSON.stringify(list()!.voice)} keyed>{saved => <VoiceForm project={props.project} locale={props.locale} start={JSON.parse(saved)} />}</Show>
      </Show>
      </div>
    </div>
  );
}

export function NewLanguagePage(props: { project: string }) {
  onSettled(() => { document.querySelector<HTMLElement>(".voice-form input")?.focus({ preventScroll: true }); });
  const base = () => projectOf(props.project)?.languages.find(item => !item.locale.includes("-x-"));
  return (
    <div class="page wide">
      <header class="place"><div class="place-name"><Sign project={props.project} link /><h1>{t("newLanguageTitle")}</h1></div></header>
      <Show when={projectOf(props.project)}><VoiceForm project={props.project} start={{ name: "", parentLocale: base()?.locale ?? "", instructions: "", glossary: {} }} /></Show>
    </div>
  );
}
