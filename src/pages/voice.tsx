/** How AI should sound in one language, tried on real texts before anything goes live. */
import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from "solid-js";
import { sampleKeys } from "../../shared/texts";
import type { Preview, Sample } from "../../server/texts";
import { keepVoice, languageOf, loadTexts, loadWorkspace, projectOf, refreshWorkspace, textsError, textsOf, unsentVoice } from "../data";
import { reasonFor } from "../desk";
import { t, tx } from "../i18n";
import { shownName } from "../languages";
import { callAction, pushToast, RequestError } from "../live";
import { aboutPreset, PresetFacts, presetOf } from "../presets";
import { TrialScreens } from "../trial-screens";
import { problemText } from "../problems";
import { go, roundUrl, textsUrl } from "../router";
import { glossaryOf, Terms, termsOf, type Term } from "../terms";
import { sayError } from "../text-actions";
import { Choice } from "../choice";
import { Failed, Icon, projectName, Said, tn, Waiting } from "../ui";
import { LanguageHead } from "./place";
import { stopping } from "./today";

const writes = { ownedWrite: true };
/** A text AI got wrong differs, too: there is nothing to show for it. */
const differs = (sample: Sample) => !sample.then || sample.then !== sample.now;

/** Changes the voice of a language the app has, or tries that of a [fresh] one from a preset, which is then added. */
export function VoiceForm(props: { project: string; locale?: string; fresh?: { preset: string; locale: string }; start: { name: string; parentLocale: string; instructions: string; glossary: Record<string, string> } }) {
  const project = () => projectOf(props.project);
  const language = () => (props.locale ? languageOf(props.project, props.locale) : undefined);
  // Continues where somebody left off without saving.
  const slot = props.locale ?? `@${props.fresh!.preset}`;
  const first = unsentVoice(props.project, slot) ?? props.start;
  const [name, setName] = createSignal(first.name, writes);
  const [parent, setParent] = createSignal(first.parentLocale, writes);
  const [instructions, setInstructions] = createSignal(first.instructions, writes);
  const [terms, setTerms] = createSignal<Term[]>(termsOf(first.glossary), writes);
  const [preview, setPreview] = createSignal<(Preview & { voice: string }) | undefined>(undefined, writes);
  const [renaming, setRenaming] = createSignal(first.name !== props.start.name, writes);
  const [trying, setTrying] = createSignal(false, writes);
  const [failed, setFailed] = createSignal("", writes);
  const [skip, setSkip] = createSignal(0, writes);
  const [focus, setFocus] = createSignal("", writes);
  const preset = () => props.fresh && presetOf(props.fresh.preset);
  const [saving, setSaving] = createSignal(false, writes);

  const locale = () => props.locale ?? props.fresh!.locale;
  /** Somebody else added it in the meantime. */
  const clash = () => !props.locale && !saving() && Boolean(languageOf(props.project, locale()));
  const glossary = () => glossaryOf(terms());
  const voice = () => ({ name: name().trim() || props.start.name, parentLocale: parent(), instructions: instructions().trim(), glossary: glossary() });
  const voiceChanged = () => instructions().trim() !== props.start.instructions || JSON.stringify(glossary()) !== JSON.stringify(props.start.glossary);
  const changed = () => voiceChanged() || parent() !== props.start.parentLocale || name().trim() !== props.start.name;

  let added = false;
  createEffect(
    () => (changed() ? { tag: locale(), name: name(), parentLocale: parent(), instructions: instructions(), glossary: glossary(), preset: props.fresh?.preset } : undefined),
    voice => { if (!added) keepVoice(props.project, slot, voice); },
  );
  function discard() {
    setName(props.start.name);
    setParent(props.start.parentLocale);
    setInstructions(props.start.instructions);
    setTerms(termsOf(props.start.glossary));
    setPreview(undefined);
    setRenaming(false);
    if (!props.fresh) return;
    // Until then, the signals still say what was just discarded.
    flush();
    void hear(0, "");
  }

  /** The language whose texts stand for how the app sounds today: this one, the one it is based on, or else the app's own. */
  const shown = () => (props.locale ? props.locale : parent());
  const listed = () => textsOf(props.project, shown() || locale());
  createEffect(() => (project()?.texts ? shown() || locale() : ""), from => { if (from && !textsOf(props.project, from)) void loadTexts(props.project, from); });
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

  async function hear(next = skip(), key = focus()) {
    if (trying()) return;
    setTrying(true);
    setFailed("");
    setSkip(next);
    setFocus(key);
    try {
      const asked = voice();
      setPreview({ ...(await callAction("languages.preview", { project: props.project, locale: locale(), ...asked, skip: next, focus: key || undefined }) as Preview), voice: JSON.stringify(asked) });
    } catch (cause) {
      setFailed(cause instanceof RequestError && cause.problem ? problemText(cause.problem).what : cause instanceof Error ? cause.message : t("unexpectedError"));
    } finally { setTrying(false); }
  }
  // Choosing a preset for the app is asking how the app sounds with it.
  if (props.fresh) onSettled(() => { if (project()?.texts) void hear(0); });

  async function save(how: "write" | "rewrite" | "only") {
    if (saving() || clash()) return;
    setSaving(true);
    const target = { project: props.project, locale: locale() }, sounds = voiceChanged(), amount = (sounds ? language()?.byAi : language()?.oldVoice) ?? 0;
    try {
      await callAction("languages.describe", { ...target, ...voice() });
      added = !props.locale;
      keepVoice(props.project, slot, undefined);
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
    <form class={["voice", { fresh: Boolean(props.fresh) }]} onSubmit={event => { event.preventDefault(); void save(props.locale ? "only" : "write"); }} onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void hear(); } }}>
      <div class="voice-form">
        <Show when={preset()}>{item => (
          <details class="more trial-facts">
            <summary>{t("sceneAbout", { name: item().name })}<Icon name="down" size={12} /></summary>
            <p class="hint">{aboutPreset(item())}</p>
            <PresetFacts preset={item()} />
          </details>
        )}</Show>
        <Show when={renaming()}>
          <label>{t("nameLabel")}<input value={name()} onInput={event => setName(event.currentTarget.value)} required autocomplete="off" /></label>
        </Show>
        <Show when={clash()}><p class="trouble" role="alert">{t("languageExists", { name: name() })}</p></Show>
        <label>{t("howItSounds")}
          <textarea class="spoken-to" rows={4} value={instructions()} onInput={event => setInstructions(event.currentTarget.value)} placeholder={t("howItSoundsPlaceholder")} />
        </label>
        <Terms terms={terms()} onChange={setTerms} />
        <p class="voice-base">
          {tx("fallsBack", { parent: <Choice label={t("basedOn")} value={parent()} options={[["", t("english")], ...(project()?.languages ?? []).filter(canStandIn).map((item): [string, string] => [item.locale, item.name])]} onChoose={setParent} /> })}
        </p>
        <Show when={!renaming()}><p class="voice-base">{t("calledName", { name: shownName(locale(), name()) })} <button type="button" class="link" onClick={() => { setRenaming(true); setTimeout(() => document.querySelector<HTMLElement>(".voice-form input")?.focus()); }}>{t("rename")}</button></p></Show>
      </div>

      <section class="sounds" aria-label={preview() ? t("then") : t("soundsNow")}>
        <header>
          <h2>{props.fresh && !outdated() ? t("textsFrom", { project: projectName(props.project) }) : preview() ? (outdated() ? t("thenBefore") : t("then")) : !today().own ? t("saysEnglish") : props.locale ? t("soundsNow") : t("saysNow", { name: parentName() })}</h2>
          <button type="button" disabled={trying() || !project()?.texts} onClick={() => void hear()}>{trying() ? t("trying") : preview() ? t("tryAgainVoice") : t("tryIt")}</button>
        </header>
        <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
        <Show when={preview()} fallback={
          <Show when={project()?.texts} fallback={<p class="hint">{t("tryNoTexts")}</p>}>
            <Show when={!props.fresh || failed()} fallback={<Waiting lines={8} />}>
            <Show when={listed()} fallback={<Show when={project()?.languages.length} fallback={<p class="hint">{t("tryText")}</p>}><Waiting lines={6} /></Show>}>
              <ol class="tries" data-stale={trying() ? "" : undefined}>
                <For each={today().samples}>{text => <li><p dir="auto"><Said kind={text.kind} value={today().own ? text.value! : text.source} lang={today().own ? shown() : "en"} /></p></li>}</For>
              </ol>
              <p class="hint">{t("tryText")}</p>
            </Show>
            </Show>
          </Show>
        }>
          {result => (
            <div data-stale={trying() || outdated() ? "" : undefined}>
              <Show when={!result().samples.some(differs)}><p class="hint">{t("tryAllSame")}</p></Show>
              <Show when={result().screens.length}>
                <TrialScreens result={result()} texts={listed()?.texts ?? []} lang={locale()} parent={parent()} busy={trying()}
                  newName={props.fresh ? voice().name : t("sceneVoice")} oldName={result().own ? t("sceneBefore") : parentName()}
                  onChoose={key => hear(skip(), key)} onOther={() => hear(skip() + 1, "")} />
              </Show>
              <Show when={result().samples.some(differs)}>
                <details class="more trial-all">
                  <summary>{t("sceneAll")}<Icon name="down" size={12} /></summary>
                  <p class="hint">{older()}</p>
                  <ol class="tries">
                    <For each={result().samples.filter(differs)}>{sample => (
                      <li>
                        <p dir="auto">{sample.then ? <Said kind={sample.kind} value={sample.then} lang={locale()} /> : <span class="hint">{t("tryRejected")}</span>}</p>
                        <Show when={sample.concern}>{concern => <p class="row-why">{reasonFor(concern())}</p>}</Show>
                        <p class="older" dir="auto"><Said kind={sample.kind} value={sample.now ?? sample.source} lang={sample.now ? (result().own ? locale() : parent()) : result().sourceLocale} /></p>
                      </li>
                    )}</For>
                  </ol>
                  <Show when={result().same}>{same => <h3 class="try-same">{tn("trySame", same())}</h3>}</Show>
                  <ol class="tries stays"><For each={result().samples.filter(item => !differs(item))}>{sample => <li><p dir="auto"><Said kind={sample.kind} value={sample.then!} lang={locale()} /></p></li>}</For></ol>
                </details>
              </Show>
            </div>
          )}
        </Show>
      </section>

      <div class="voice-save">
        <Show
          when={props.locale}
          fallback={
            <>
              <button type="submit" class="primary" disabled={saving() || clash()}>{tn("addAndWrite", project()?.texts ?? 0, { name: name().trim() || props.start.name })}</button>
              <button type="button" disabled={saving() || clash()} onClick={() => void save("only")}>{t("addOnly")}</button>
              <p class="hint">{t("addHint", { project: projectName(props.project) })}</p>
              <Show when={changed()}><p class="not-saved">{t("languageNotSaved")} <button type="button" class="link" disabled={trying()} onClick={discard}>{t("startOver")}</button></p></Show>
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
