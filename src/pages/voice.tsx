/** How AI should sound in one language, tried on real texts before anything goes live. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { plain, readable, sampleKeys } from "../../shared/texts";
import type { Preview, Sample } from "../../server/texts";
import { keepVoice, languageOf, loadTexts, loadWorkspace, projectOf, refreshWorkspace, textsError, textsOf, unsentVoice } from "../data";
import { reasonFor } from "../desk";
import { t, tx } from "../i18n";
import { localeFor, shownName, suggestions, type Suggestion } from "../languages";
import { callAction, pushToast, RequestError } from "../live";
import { problemText } from "../problems";
import { go, roundUrl, textsUrl } from "../router";
import { sayError } from "../text-actions";
import { Choice, Failed, Icon, projectName, Said, Sign, tn, Waiting } from "../ui";
import { LanguageHead } from "./place";
import { stopping } from "./today";

const writes = { ownedWrite: true };
type Term = { from: string; to: string };
const differs = (sample: Sample) => sample.then !== sample.now;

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
  const [preview, setPreview] = createSignal<(Preview & { voice: string }) | undefined>(undefined, writes);
  const [renaming, setRenaming] = createSignal(!props.locale || first.name !== props.start.name, writes);
  const [trying, setTrying] = createSignal(false, writes);
  const [failed, setFailed] = createSignal("", writes);
  const [skip, setSkip] = createSignal(0, writes);
  const [saving, setSaving] = createSignal(false, writes);

  const taken = () => project()?.languages.map(item => item.locale) ?? [];
  const locale = () => props.locale ?? (picked()?.name === name().trim() ? picked()!.locale : localeFor(name(), parent()));
  const clash = () => !props.locale && taken().includes(locale());
  const glossary = () => Object.fromEntries(terms().filter(term => term.from.trim() && term.to.trim()).map(term => [term.from.trim(), term.to.trim()]));
  const voice = () => ({ name: name().trim() || locale(), parentLocale: parent(), instructions: instructions().trim(), glossary: glossary() });
  const voiceChanged = () => instructions().trim() !== props.start.instructions || JSON.stringify(glossary()) !== JSON.stringify(props.start.glossary);
  const changed = () => voiceChanged() || parent() !== props.start.parentLocale || name().trim() !== props.start.name;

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
    setRenaming(!props.locale);
  }

  /** The language whose texts stand for how the app sounds today: this one, the one it is based on, or else the app's own. */
  const shown = () => (props.locale ? props.locale : parent());
  const listed = () => textsOf(props.project, shown() || project()?.languages[0]?.locale || "");
  createEffect(() => (project()?.texts ? shown() || project()?.languages[0]?.locale : ""), from => { if (from && !textsOf(props.project, from)) void loadTexts(props.project, from); });
  const today = createMemo(() => {
    const texts = new Map((listed()?.texts ?? []).map(text => [text.key, text])), written = [...texts.values()].filter(text => text.value !== null);
    // The same texts a trial begins with: AI's, because it never writes over people.
    const byAi = written.filter(text => text.origin !== "human" && text.origin !== "cli"), spoken = byAi.length ? byAi : written;
    const own = Boolean(shown()) && spoken.length > 0;
    const keys = sampleKeys(key => texts.get(key)!.source, own ? spoken.map(text => text.key) : [...texts.keys()], props.start.glossary, 0, props.locale ? 5 : 3);
    return { own, samples: keys.map(key => texts.get(key)!) };
  });
  const parentName = () => languageOf(props.project, parent())?.name ?? t("english");
  /** What the grey line under each sample is. */
  const older = () => {
    const changed = preview()!.samples.filter(differs);
    if (!changed.length) return "";
    if (!changed.some(item => item.now)) return t("greyEnglish");
    if (!preview()!.own) return t("greyOther", { name: parentName() });
    return changed.every(item => !item.written) ? t("greyOldVoice") : t("greyNow");
  };
  const outdated = () => preview() && preview()!.voice !== JSON.stringify(voice());

  /** Two languages must not stand in for each other. */
  const canStandIn = (item: { locale: string; parentLocale: string }) => {
    for (let at: typeof item | undefined = item, steps = 0; at && steps < 9; at = languageOf(props.project, at.parentLocale), steps++) if (at.locale === props.locale) return false;
    return true;
  };

  /** What AI could do with the new voice right away. */
  const offer = (): "rewrite" | "write" | "" => (!voiceChanged() || language()?.run ? "" : language()?.byAi ? "rewrite" : language()?.missing ? "write" : "");

  /** AI's texts that somebody has read; rewriting may change them too. */
  const readOnes = () => Math.max(0, (language()?.byAi ?? 0) - (language()?.unseen ?? 0));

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
      const asked = voice();
      setPreview({ ...(await callAction("languages.preview", { project: props.project, locale: locale(), ...asked, skip: next }) as Preview), voice: JSON.stringify(asked) });
    } catch (cause) {
      setFailed(cause instanceof RequestError && cause.problem ? problemText(cause.problem).what : cause instanceof Error ? cause.message : t("unexpectedError"));
    } finally { setTrying(false); }
  }

  async function save(how: "write" | "rewrite" | "only") {
    if (saving() || !locale() || clash()) return;
    setSaving(true);
    const target = { project: props.project, locale: locale() }, sounds = voiceChanged(), amount = (sounds ? language()?.byAi : language()?.oldVoice) ?? 0;
    try {
      await callAction("languages.describe", { ...target, ...voice() });
      added = !props.locale;
      keepVoice(props.project, props.locale ?? "", undefined);
      if (how === "write") await callAction("languages.translate", target);
      if (how === "rewrite") await callAction("languages.rewrite", target);
      const doubts = language()?.odd ?? 0;
      await loadWorkspace();
      setTimeout(refreshWorkspace, 400);
      void loadTexts(target.project, target.locale);
      const clashing = how === "only" && sounds ? Math.max(0, (languageOf(target.project, target.locale)?.odd ?? 0) - doubts) : 0;
      if (clashing) { pushToast(`${t("voiceSaved")} ${tn("nowOdd", clashing)}`, "success", { label: tn("lookAction", clashing), during: () => true, run: () => go(roundUrl(target.project, target.locale, "look")) }); return; }
      pushToast(how === "only" ? t(sounds ? "voiceSaved" : "settingsSaved") : how === "rewrite" ? tn("rewriteStarted", amount) : tn("aiStarted", props.locale ? language()?.missing ?? 0 : project()?.texts ?? 0), "success", how === "only" ? undefined : stopping([target]));
      if (!props.locale || how !== "only") go(textsUrl(target.project, target.locale));
    } catch (cause) { sayError(cause); } finally { setSaving(false); }
  }

  return (
    <form class="voice" onSubmit={event => { event.preventDefault(); void save(props.locale ? "only" : "write"); }} onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void hear(); } }}>
      <div class="voice-form">
        <Show when={!props.locale}>
          <div class="picks">
            <p class="label">{t("pickLanguage")}</p>
            <div class="chips"><For each={suggestions(taken())}>{item => <button type="button" class="chip" aria-pressed={picked()?.locale === item.locale && name() === item.name ? "true" : "false"} onClick={() => choose(item)}>{item.name}</button>}</For></div>
          </div>
        </Show>
        <Show when={renaming()}>
          <label>{props.locale ? t("nameLabel") : t("nameLabelNew")}<input value={name()} onInput={event => setName(event.currentTarget.value)} placeholder={t("namePlaceholder")} required autocomplete="off" /></label>
        </Show>
        <Show when={clash()}><p class="trouble" role="alert">{t("languageExists", { name: name() })}</p></Show>
        <label>{t("howItSounds")}
          <textarea class="spoken-to" rows={props.locale ? 4 : 3} value={instructions()} onInput={event => setInstructions(event.currentTarget.value)} placeholder={t("howItSoundsPlaceholder")} />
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
        <p class="voice-base">
          {tx("fallsBack", { parent: <Choice label={t("basedOn")} value={parent()} options={[["", t("english")], ...(project()?.languages ?? []).filter(canStandIn).map((item): [string, string] => [item.locale, item.name])]} onChoose={setParent} /> })}
        </p>
        <Show when={!renaming()}><p class="voice-base">{t("calledName", { name: shownName(props.locale ?? "", name()) })} <button type="button" class="link" onClick={() => { setRenaming(true); setTimeout(() => document.querySelector<HTMLElement>(".voice-form input")?.focus()); }}>{t("rename")}</button></p></Show>
      </div>

      <section class="sounds" aria-label={preview() ? t("then") : t("soundsNow")}>
        <header>
          <h2>{preview() ? (outdated() ? t("thenBefore") : t("then")) : !today().own ? t("saysEnglish") : props.locale ? t("soundsNow") : t("saysNow", { name: parentName() })}</h2>
          <button type="button" disabled={trying() || !locale() || !project()?.texts} onClick={() => void hear()}>{trying() ? t("trying") : preview() ? t("tryAgainVoice") : t("tryIt")}</button>
        </header>
        <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
        <Show when={preview()} fallback={
          <Show when={project()?.texts} fallback={<p class="hint">{t("tryNoTexts")}</p>}>
            <Show when={listed()} fallback={<Show when={project()?.languages.length} fallback={<p class="hint">{t("tryText")}</p>}><Waiting lines={6} /></Show>}>
              <ol class="tries" data-stale={trying() ? "" : undefined}>
                <For each={today().samples}>{text => <li><p><Said kind={text.kind} value={today().own ? text.value! : text.source} lang={today().own ? shown() : "en"} /></p></li>}</For>
              </ol>
              <p class="hint">{props.locale ? t("tryText") : t("tryTextNew")}</p>
            </Show>
          </Show>
        }>
          {result => (
            <div data-stale={trying() || outdated() ? "" : undefined}>
              <Show when={result().samples.some(differs)}>
                <p class="hint">{older()}</p>
                <ol class="tries">
                  <For each={result().samples.filter(differs)}>{sample => (
                    <li>
                      <p>{sample.then ? <Changed before={sample.now} after={sample.then} kind={sample.kind} lang={locale()} /> : <span class="hint">{t("tryRejected")}</span>}</p>
                      <Show when={sample.concern}>{concern => <p class="row-why">{reasonFor(concern())}</p>}</Show>
                      <p class="older"><Said kind={sample.kind} value={sample.now ?? sample.source} lang={sample.now ? locale() : "en"} /></p>
                    </li>
                  )}</For>
                </ol>
              </Show>
              <Show when={result().same}>
                {same => (
                  <>
                    <h3 class="try-same">{result().samples.some(differs) ? tn("trySame", same()) : t("tryAllSame")}</h3>
                    <ol class="tries stays"><For each={result().samples.filter(item => !differs(item))}>{sample => <li><p><Said kind={sample.kind} value={sample.then!} lang={locale()} /></p><Show when={sample.concern}>{concern => <p class="row-why">{reasonFor(concern())}</p>}</Show></li>}</For></ol>
                  </>
                )}
              </Show>
              <button type="button" class="link" disabled={trying()} onClick={() => void hear(skip() + 1)}>{t("tryOther")}</button>
            </div>
          )}
        </Show>
      </section>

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
            {offer() === "rewrite" && readOnes() ? ` ${tn("alsoRead", readOnes())}` : ""}
            {voiceChanged() && language()?.byPeople ? ` ${tn("peopleStay", language()!.byPeople)}` : ""}
          </p>
          <Show when={changed()}><p class="not-saved">{t("voiceNotSaved")} <button type="button" class="link" onClick={discard}>{t("discard")}</button></p></Show>
          <Show when={!voiceChanged() && !language()?.run && language()?.oldVoice}>
            {amount => <p class="old-voice"><span>{tn("oldVoice", amount())}</span> <button type="button" class="link" disabled={saving()} onClick={() => void save("rewrite")}>{t("rewriteThem")}</button></p>}
          </Show>
        </Show>
      </div>
    </form>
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
