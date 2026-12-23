/** Presets in the interface: the list, how one sounds, what to know about it, and the dialog that makes one. */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { presetGroups, presetTitle, sampleTexts, type Preset, type PresetGroup } from "../shared/presets";
import { keepVoice, unsentVoice } from "./data";
import { spoken, t, tx, type Key } from "./i18n";
import { dialectTag, knownTag, nameOf, presetLanguage } from "./languages";
import { callAction, pushToast, RequestError } from "./live";
import { problemText } from "./problems";
import { go, route, withQuery } from "./router";
import { glossaryOf, Terms, termsOf, type Term } from "./terms";
import { Choice, Dialog, Icon } from "./ui";

const writes = { ownedWrite: true };
const [presets, setPresets] = createSignal<Preset[] | undefined>(undefined, writes);
const [presetsError, setPresetsError] = createSignal("", writes);
export { presets, presetsError };
export const presetOf = (id: string) => presets()?.find(preset => preset.id === id);
const groupNames: Record<PresetGroup, Key> = {
  german: "presetsGerman", english: "presetsEnglish", romance: "presetsRomance", north: "presetsNorth", east: "presetsEast",
  middle: "presetsMiddle", asia: "presetsAsia", africa: "presetsAfrica", pacific: "presetsPacific", fun: "presetsFun",
};
export const groupName = (group: Preset["group"]) => t(group ? groupNames[group] : "presetsOwn");

export async function loadPresets(): Promise<Preset[]> {
  try {
    const { presets: list }: { presets: Preset[] } = await callAction("presets.list", { in: presetLanguage() });
    setPresets(list);
    setPresetsError("");
    return list;
  } catch (cause) {
    setPresetsError(cause instanceof Error ? cause.message : t("unexpectedError"));
    throw cause;
  }
}
/** For a page that shows them: loads them now and again when the interface changes its language. */
export const keepPresets = () => createEffect(presetLanguage, () => { void loadPresets().catch(() => {}); });

const whyNot = (cause: unknown) => (cause instanceof RequestError && cause.problem ? problemText(cause.problem).what : cause instanceof Error ? cause.message : t("unexpectedError"));
type Voice = Pick<Preset, "name" | "locale" | "instructions" | "glossary">;
const askSamples = async ({ name, locale, instructions, glossary }: Voice) => (await callAction("presets.try", { name, locale, instructions, glossary }) as { samples: string[] }).samples;

/** How a voice says four things every app says, with the English under each. */
function Examples(props: { samples: string[]; lang: string }) {
  return (
    <ol class="tries">
      <For each={props.samples} keyed={false}>{(sample, i) => (
        <li><p class="said" lang={props.lang} dir="auto">{sample()}</p><Show when={sample() !== sampleTexts[i]}><p class="older" lang="en">{sampleTexts[i]}</p></Show></li>
      )}</For>
    </ol>
  );
}

/** Which presets AI is writing examples for, and why it could not. */
const [writing, setWriting] = createSignal<Record<string, string>>({}, writes);
/** Examples for a preset of somebody's own that has none, so that it can be heard like all others. */
export async function writeExamples(preset: Preset) {
  if (writing()[preset.id] === "") return;
  setWriting(all => ({ ...all, [preset.id]: "" }));
  try {
    const samples = await askSamples(preset);
    // It may have been changed or deleted while AI was writing.
    try {
      await callAction("presets.update", { preset: preset.id, ifRevision: preset.revision, samples });
    } catch (cause) {
      if (!(cause instanceof RequestError && [404, 409].includes(cause.status))) throw cause;
    }
    setWriting(({ [preset.id]: _done, ...others }) => others);
    await loadPresets();
  } catch (cause) { setWriting(all => ({ ...all, [preset.id]: whyNot(cause) })); }
}

export function PresetExamples(props: { preset: Preset }) {
  return (
    <Show when={props.preset.samples.length} fallback={
      <Show when={writing()[props.preset.id] !== ""} fallback={<p class="hint" role="status">{t("examplesComing")}</p>}>
        <Show when={writing()[props.preset.id]} fallback={<button type="button" onClick={() => void writeExamples(props.preset)}>{t("examplesShow")}</button>}>
          {why => <p class="trouble" role="alert">{why()} <button type="button" class="link" onClick={() => void writeExamples(props.preset)}>{t("tryAgain")}</button></p>}
        </Show>
      </Show>
    }><Examples samples={props.preset.samples} lang={props.preset.locale} /></Show>
  );
}

/** Whether the browser knows the language; otherwise it would answer for another one. */
const knows = (locale: string) => Intl.NumberFormat.supportedLocalesOf(locale).length > 0;
const quoted = (word: string) => (spoken().startsWith("de") ? `„${word}“` : `“${word}”`);

export function aboutPreset(preset: Preset): string {
  if (preset.where) return preset.where;
  if (preset.speakers === null) return preset.own ? t("presetBasedOn", { language: nameOf(preset.locale.replace(/-x-.*$/, "")) }) : "";
  const people = new Intl.NumberFormat(spoken(), { notation: "compact", compactDisplay: "long", maximumSignificantDigits: 2 }).format(preset.speakers);
  const places = new Intl.ListFormat(spoken()).format(preset.regions.map(place => new Intl.DisplayNames([spoken()], { type: "region" }).of(place) ?? place));
  return t(preset.regions.length === 1 ? "knownIn" : "knownMostly", { people, places });
}

/** What to know before an app speaks it. */
export function PresetFacts(props: { preset: Preset }) {
  const facts = createMemo((): [name: string, value: string][] => {
    const { preset } = props, { locale } = preset, script = new Intl.Locale(locale).maximize().script ?? "Latn";
    const forms = knows(locale) ? new Intl.PluralRules(locale).resolvedOptions().pluralCategories.length : 2;
    const notes = [
      script !== "Latn" && t("factScript", { script: new Intl.DisplayNames([spoken()], { type: "script" }).of(script) ?? script }),
      ["Arab", "Hebr"].includes(script) && t("factRtl"),
      forms === 1 ? t("factOneForm") : forms > 2 && t("factForms", { count: forms }),
    ].filter(Boolean) as string[];
    return ([
      [t("factVoice"), preset.instructions || t("voiceNone")],
      preset.you && [t("factYou"), quoted(preset.you)],
      Object.keys(preset.glossary).length > 0 && [t("terms"), Object.entries(preset.glossary).map(([from, to]) => `${from}: ${to}`).join(", ")],
      knows(locale) && [t("factFormats"), `${new Intl.NumberFormat(locale).format(1234.5)}, ${new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date())}`],
      notes.length > 0 && [t("factNotes"), notes.join(" ")],
    ] as ([string, string] | false | null | "")[]).filter((fact): fact is [string, string] => Boolean(fact));
  });
  return <dl class="preset-facts"><For each={facts()} keyed={false}>{fact => <div><dt>{fact()[0]}</dt><dd><bdi>{fact()[1]}</bdi></dd></div>}</For></dl>;
}

/** Every built-in preset by group, for a list to choose from. */
const kinds = () => presetGroups.map(group => ({ group, presets: (presets() ?? []).filter(preset => preset.group === group) }));
const tones = ["toneWarm", "toneShort", "tonePlayful", "toneCalm", "toneEasy", "toneFormal"] as const;

/**
 * Makes a preset or changes one of somebody's own. What `?make=` says decides: an own preset is changed, a built-in one is
 * the start of a new one, anything else starts from [basis]. What is typed and not saved is kept, as everywhere.
 */
function Maker(props: { make: string; project: string; basis: string; onSaved: (preset: Preset) => void; onClose: () => void }) {
  const from = presetOf(props.make), editing = from?.own ? from : undefined;
  // A draft of a preset that is gone can still become a new one.
  const slot = `+${["new", "named"].includes(props.make) ? "" : props.make}`, all = presets()!.filter(preset => !preset.own);
  const old = !from ? unsentVoice(props.project, "") : undefined;
  const draft = unsentVoice(props.project, slot) ?? (old?.preset ? undefined : old);
  const nearest = (locale: string) => all.find(preset => preset.locale === locale) ?? all.find(preset => preset.locale === locale.replace(/-x-.*$/, ""));
  const start = editing ? nearest(editing.locale) : from ?? nearest(draft?.parentLocale || props.basis);
  const first = {
    name: editing?.name ?? "", kind: (start ?? all[0]!).id,
    everybody: Boolean(editing && start?.locale === editing.locale), glossary: editing?.glossary ?? {},
  };
  const suggested = props.make === "named" ? route().query.get("q")?.trim().slice(0, 120) : undefined;
  const [name, setName] = createSignal(draft?.name ?? suggested ?? first.name, writes);
  const [kind, setKind] = createSignal(draft?.preset && presetOf(draft.preset) ? draft.preset : first.kind, writes);
  const [everybody, setEverybody] = createSignal(draft?.everybody ?? first.everybody, writes);
  /** Until somebody types, it says what the language it is based on says. */
  const [typed, setTyped] = createSignal<string | undefined>(draft ? (draft.preset && draft.instructions === presetOf(draft.preset)?.instructions ? undefined : draft.instructions) : editing?.instructions, writes);
  const [terms, setTerms] = createSignal<Term[]>(termsOf(draft?.glossary ?? first.glossary), writes);
  const [heard, setHeard] = createSignal<{ samples: string[]; voice: string } | undefined>(undefined, writes);
  const [asking, setAsking] = createSignal(false, writes);
  const [saving, setSaving] = createSignal(false, writes);
  const [failed, setFailed] = createSignal("", writes);

  const basis = () => presetOf(kind())!;
  /** "Faroese" needs nothing to be based on. */
  const known = createMemo(() => (editing ? (start ? undefined : editing.locale) : knownTag(name())));
  const instructions = () => typed() ?? (known() ? "" : basis().instructions);
  const locale = () => (editing && kind() === first.kind && everybody() === first.everybody ? editing.locale : known() ?? (everybody() ? basis().locale : dialectTag(name() || basis().name, basis().locale)));
  const voice = (): Voice => ({ name: name().trim() || basis().name, locale: locale(), instructions: instructions().trim(), glossary: glossaryOf(terms()) });
  const sound = () => JSON.stringify(voice());
  const changed = () => name() !== first.name || kind() !== first.kind || everybody() !== first.everybody || (typed() ?? editing?.instructions) !== editing?.instructions || JSON.stringify(glossaryOf(terms())) !== JSON.stringify(first.glossary);

  let done = false;
  createEffect(() => (changed() ? { tag: "", name: name(), parentLocale: "", instructions: instructions(), glossary: glossaryOf(terms()), preset: kind(), everybody: everybody() } : undefined), next => { if (!done) keepVoice(props.project, slot, next); });
  const forget = () => {
    done = true;
    keepVoice(props.project, slot, undefined);
    // Begun before there were presets, and taken over above.
    if (old && !old.preset) keepVoice(props.project, "", undefined);
  };

  const sentence = (tone: typeof tones[number]) => t(tone).split("|") as [string, string];
  function changeBasis(id: string) {
    // Switching the language should keep tone choices without keeping the first language's instructions.
    const text = typed(), previous = basis().instructions;
    if (text && (text === previous || text.startsWith(previous + " "))) setTyped(presetOf(id)!.instructions + text.slice(previous.length));
    setKind(id);
  }
  function toggle(tone: typeof tones[number]) {
    const [, said] = sentence(tone), text = instructions();
    setTyped(text.includes(said) ? text.replace(said, "").replace(/ {2,}/g, " ").trim() : `${text.trim()} ${said}`.trim());
  }

  async function hear() {
    if (asking()) return;
    setAsking(true);
    setFailed("");
    try { const now = sound(); setHeard({ samples: await askSamples(voice()), voice: now }); } catch (cause) { setFailed(whyNot(cause)); } finally { setAsking(false); }
  }
  async function save() {
    if (saving() || !name().trim()) return;
    setSaving(true);
    try {
      const samples = heard()?.voice === sound() ? heard()!.samples : undefined;
      const { preset }: { preset: Preset } = editing ? await callAction("presets.update", { preset: editing.id, ...voice(), samples }) : await callAction("presets.create", { ...voice(), samples });
      forget();
      setPresets(list => [preset, ...(list ?? []).filter(item => item.id !== preset.id)]);
      if (!preset.samples.length) void writeExamples(preset);
      props.onSaved(preset);
      pushToast(t("presetSaved", { name: preset.name }), "success");
    } catch (cause) { setFailed(whyNot(cause)); } finally { setSaving(false); }
  }

  return (
    <Dialog open wide locked={changed()} busy={saving() || !name().trim()} title={editing ? t("presetChange", { name: editing.name }) : t("presetNew")} confirm={t("presetSave")} onConfirm={() => void save()} onClose={() => { props.onClose(); }} onCancel={() => { forget(); props.onClose(); }}>
      <div class="maker">
        <label>{t("nameLabel")}<input value={name()} onInput={event => setName(event.currentTarget.value)} placeholder={t("presetNamePlaceholder")} required maxlength={120} autocomplete="off" /></label>
        <Show when={!known()}>
          <label>{t("presetKind")}
            <select value={kind()} onChange={event => changeBasis(event.currentTarget.value)}>
              <For each={kinds()}>{({ group, presets }) => <optgroup label={groupName(group)}><For each={presets}>{preset => <option value={preset.id} selected={preset.id === kind()}>{presetTitle(preset)}</option>}</For></optgroup>}</For>
            </select>
          </label>
        </Show>
        <div class="tones">
          <label>{t("howItSounds")}<textarea class="spoken-to" rows={4} maxlength={4000} value={instructions()} onInput={event => setTyped(event.currentTarget.value)} placeholder={t("howItSoundsPlaceholder")} /></label>
          <div class="chips"><For each={tones}>{tone => <button type="button" class="chip" aria-pressed={instructions().includes(sentence(tone)[1]) ? "true" : "false"} onClick={() => toggle(tone)}>{sentence(tone)[0]}</button>}</For></div>
        </div>
        <Show when={!known()}>
          <p class="voice-base">{tx("presetFor", { when: <Choice label={t("presetForLabel")} value={everybody() ? "all" : ""} options={[["", t("presetForChosen")], ["all", t("presetForAll", { language: basis().name })]]} onChoose={value => setEverybody(value === "all")} /> })}</p>
        </Show>
        <details class="more" open={terms().length > 1}><summary>{t("terms")}<Icon name="down" size={12} /></summary><Terms terms={terms()} onChange={setTerms} /></details>
        <p class="hint">{t("presetSharing")}</p>
      </div>
      <section class="sounds" aria-label={t("examplesTitle")}>
        <header><h3>{t("examplesTitle")}</h3><button type="button" disabled={asking() || !(name().trim() || instructions().trim())} onClick={() => void hear()}>{asking() ? t("trying") : heard() ? t("tryAgainVoice") : t("examplesShow")}</button></header>
        <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
        <Show when={heard()?.samples ?? (editing?.samples.length ? editing.samples : undefined)} fallback={<p class="hint">{t("examplesHint")}</p>}>
          {samples => <div data-stale={asking() || (heard() ? heard()!.voice !== sound() : changed()) ? "" : undefined}><Examples samples={samples()} lang={locale()} /></div>}
        </Show>
      </section>
    </Dialog>
  );
}

/** Opens with `?make=`, so that Back closes it and a link leads to it. */
export const makeUrl = (id = "new") => withQuery({ make: id });
export function PresetMaker(props: { project?: string; basis?: string; onSaved?: (preset: Preset) => void }) {
  const close = () => { if (route().query.get("make")) go(withQuery({ make: undefined }), { replace: true }); };
  return (
    <Show when={presets()?.length ? route().query.get("make") : undefined} keyed>
      {make => <Maker make={make} project={props.project ?? ""} basis={props.basis || spoken()} onClose={close} onSaved={preset => { if (props.onSaved) props.onSaved(preset); else close(); }} />}
    </Show>
  );
}
