/** A new language in two steps: choose a preset by how it sounds, then try it on the app. */
import { createEffect, createMemo, For, onSettled, Show } from "solid-js";
import { loosely } from "../../shared/texts";
import { presetGroups, presetTitle, type Preset } from "../../shared/presets";
import { keepVoice, projectOf, unsentVoice } from "../data";
import { t } from "../i18n";
import { languageFrom, namesFor, parentOf } from "../languages";
import { aboutPreset, groupName, keepPresets, loadPresets, makeUrl, PresetExamples, PresetFacts, PresetMaker, presetOf, presets, presetsError } from "../presets";
import { go, newLanguageUrl, route, textsUrl, withQuery } from "../router";
import { Failed, Icon, projectName, Waiting } from "../ui";
import { VoiceForm } from "./voice";

const takenIn = (project: string) => projectOf(project)?.languages ?? [];
/** On a phone the list and a preset are two screens, so opening one is a step Back leads away from. */
const isPhone = () => matchMedia("(max-width: 860px)").matches;

/** Which of the two steps this is; the first leads back to choosing. */
function Steps(props: { project: string; use?: string }) {
  const second = () => t("stepTry", { project: projectName(props.project) });
  return (
    <ol class="steps">
      <li aria-current={props.use ? undefined : "step"}><Show when={props.use} fallback={t("stepChoose")}>{id => <a href={newLanguageUrl(props.project, { look: id() })}>{t("stepChoose")}</a>}</Show></li>
      <li aria-current={props.use ? "step" : undefined}>{second()}</li>
    </ol>
  );
}

/** Other words people may type for a preset: its language in its own words, who it is for, how it says "you". */
const searchable = (text: string) => text.toLowerCase().normalize("NFD").replace(/(?<=[a-z])\p{M}+/gu, "").normalize("NFC");
const wordsFor = new WeakMap<Preset, string>();
function wordsOf(preset: Preset): string {
  const known = wordsFor.get(preset);
  if (known !== undefined) return known;
  const words = searchable([presetTitle(preset), ...namesFor(preset.locale), preset.locale, preset.where, preset.you, aboutPreset(preset)].filter(Boolean).join(" "));
  wordsFor.set(preset, words);
  return words;
}

function Picker(props: { project: string }) {
  let field: HTMLInputElement | undefined, scroller: HTMLElement | undefined, detail: HTMLElement | undefined;
  const taken = () => takenIn(props.project);
  const query = () => route().query.get("q") ?? "";
  const shown = createMemo(() => {
    const words = searchable(query()).split(/\s+/).filter(Boolean).map(word => new RegExp(`(^|[^\\p{L}\\p{N}])${loosely(word)}`, "u"));
    return (presets() ?? []).filter(preset => words.every(word => word.test(wordsOf(preset))));
  });
  const groups = createMemo(() => [null, ...presetGroups].map(group => ({ id: group ?? "own", group, presets: shown().filter(preset => preset.group === group) })).filter(item => item.presets.length));
  const ordered = createMemo(() => groups().flatMap(item => item.presets));
  const target = (preset: Preset) => languageFrom(preset, taken());
  const free = (preset: Preset) => !target(preset).added;
  const asked = () => route().query.get("look") ?? "";
  const selected = createMemo(() => ordered().find(preset => preset.id === asked()) ?? ordered().find(preset => free(preset) && !preset.style) ?? ordered()[0]);

  const open = (id: string) => go(withQuery({ look: id }), { replace: !isPhone() });
  const use = (preset: Preset) => { if (free(preset)) go(newLanguageUrl(props.project, { use: preset.id })); };
  const reveal = () => requestAnimationFrame(() => scroller?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }));
  function keys(event: KeyboardEvent) {
    if (event.isComposing) return;
    const all = ordered(), at = all.findIndex(preset => preset.id === selected()?.id);
    if (event.key === "Enter" && event.target === field) {
      const preset = selected();
      if (preset) isPhone() ? open(preset.id) : use(preset);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !isPhone()) {
      const next = all[at + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { open(next.id); reveal(); }
    } else return;
    event.preventDefault();
  }
  const make = () => go(makeUrl(shown().length ? "new" : "named"));
  createEffect(() => selected()?.id, () => { detail?.scrollTo(0, 0); });
  createEffect(() => route().query.get("look"), id => { if (id && isPhone()) window.scrollTo(0, 0); });
  onSettled(() => { if (!isPhone()) field?.focus({ preventScroll: true }); });
  // Coming back to a preset further down.
  createEffect(() => Boolean(presets()), there => { if (there && asked()) reveal(); });

  return (
    <div class="columns">
      <section class="list" aria-label={t("presetsTitle")} ref={el => { scroller = el; }} onKeyDown={keys}>
        <div class="list-head">
          <label class="find"><Icon name="search" /><input ref={el => { field = el; }} type="search" value={query()} placeholder={t("findPreset")} aria-label={t("findPreset")} autocomplete="off" spellcheck={false} onInput={event => go(withQuery({ q: event.currentTarget.value || undefined, look: undefined }), { replace: true })} /></label>
          <button type="button" title={t("presetNew")} aria-label={t("presetNew")} onClick={make}><Icon name="plus" size={15} /><span>{t("presetNew")}</span></button>
        </div>
        <For each={groups()} keyed={item => item.id} fallback={<div class="notice"><h2>{t("nothingFound", { query: query() })}</h2><p>{t("presetNoneText")}</p><div class="actions"><button type="button" class="primary" onClick={make}>{t("presetMakeNamed", { name: query().trim() })}</button></div></div>}>{item => (
          <section class="part">
            <h2>{groupName(item().group)}<Show when={!item().group}><a href="/settings#presets">{t("settings")}</a></Show></h2>
            <ul><For each={item().presets} keyed={preset => preset.id}>{preset => (
              <li><button type="button" class="row" aria-current={selected()?.id === preset().id ? "true" : undefined} onClick={() => open(preset().id)} onDblClick={() => use(preset())}>
                <span class="row-text"><strong>{presetTitle(preset())}</strong><span class="said" lang={preset().locale} dir="auto">{preset().samples[1] ?? preset().instructions}</span></span>
                <Show when={!free(preset())}><span class="row-state">{t("presetThere")}</span></Show>
              </button></li>
            )}</For></ul>
          </section>
        )}</For>
      </section>
      <section class="detail" ref={el => { detail = el; }} aria-label={t("presetChosen")}>
        <Show when={selected()}>
          {preset => (
            <article class="preset">
              <header>
                <div>
                  <h2>{presetTitle(preset())}</h2>
                  <p class="hint">{preset().own ? t("presetCustom") : t("presetBuiltIn")}</p>
                  <Show when={aboutPreset(preset())}>{about => <p class="hint">{about()}</p>}</Show>
                </div>
                <div class="preset-use">
                  <Show when={free(preset())} fallback={<><p class="hint">{t("presetTaken", { project: projectName(props.project), language: target(preset()).name })}</p><a class="button" href={textsUrl(props.project, target(preset()).locale)}>{t("openTexts")}</a></>}>
                    <button type="button" class="primary" onClick={() => use(preset())}>{t("presetTry", { project: projectName(props.project) })}</button>
                  </Show>
                  <button type="button" class="plain" onClick={() => go(makeUrl(preset().id))}><Icon name="edit" size={14} />{preset().own ? t("change") : t("presetFrom")}</button>
                </div>
              </header>
              <section class="sounds" aria-label={t("examplesTitle")}><PresetExamples preset={preset()} /></section>
              <PresetFacts preset={preset()} />
            </article>
          )}
        </Show>
      </section>
    </div>
  );
}

/** What was chosen stays as it is, also when the app has the language a moment later. */
function TryOut(props: { project: string; use: string }) {
  onSettled(() => { if (isPhone()) window.scrollTo(0, 0); });
  const preset = presetOf(props.use), taken = takenIn(props.project), language = preset && languageFrom(preset, taken);
  if (!language || language.added) return (
    <div class="notice">
      <h2>{language ? t("presetTaken", { project: projectName(props.project), language: language.name }) : t("presetGone")}</h2>
      <div class="actions"><Show when={language}>{item => <a class="button" href={textsUrl(props.project, item().locale)}>{t("openTexts")}</a>}</Show><a class="button primary" href={newLanguageUrl(props.project)}>{t("stepChoose")}</a>
        <Show when={unsentVoice(props.project, `@${props.use}`)}><button type="button" onClick={() => keepVoice(props.project, `@${props.use}`, undefined)}>{t("discard")}</button></Show>
      </div>
    </div>
  );
  return (
    <>
      <header class="place"><h1>{t("presetOn", { name: language.name, project: projectName(props.project) })}</h1><Steps project={props.project} use={props.use} /></header>
      <VoiceForm project={props.project} fresh={{ preset: props.use, locale: language.locale }} start={{ name: language.name, parentLocale: parentOf(language.locale, taken.map(item => item.locale)), instructions: preset!.instructions, glossary: preset!.glossary }} />
    </>
  );
}

export function NewLanguagePage(props: { project: string }) {
  keepPresets();
  const project = () => projectOf(props.project), using = () => route().query.get("use") ?? "";
  const loading = () => <Show when={presetsError()} fallback={<Waiting lines={9} />}><Failed what={presetsError()} retry={() => void loadPresets().catch(() => {})} /></Show>;
  return (
    <Show when={using()} keyed fallback={
      <div class="texts presets" data-open={route().query.get("look") ? "" : undefined}>
        <header class="place"><h1>{t("newLanguageFor", { project: projectName(props.project) })}</h1><Steps project={props.project} /></header>
        <Show when={presets()} fallback={<div class="page">{loading()}</div>}><Picker project={props.project} /></Show>
        <PresetMaker project={props.project} basis={project()?.languages.find(item => !item.locale.includes("-x-"))?.locale} onSaved={preset => go(withQuery({ make: undefined, q: undefined, look: preset.id }), { replace: true })} />
      </div>
    }>
      {use => <div class="page wide"><Show when={Boolean(presets() && project())} fallback={loading()}><TryOut project={props.project} use={use} /></Show></div>}
    </Show>
  );
}
