/** Personal settings and the language presets shared across apps. */
import { For, Show } from "solid-js";
import { presetTitle, type Preset } from "../../shared/presets";
import { AccountSettings } from "../account";
import { t } from "../i18n";
import { nameOf } from "../languages";
import { callAction, pushToast } from "../live";
import { keepPresets, loadPresets, makeUrl, PresetMaker, presets, presetsError } from "../presets";
import { go } from "../router";
import { sayError } from "../text-actions";
import { Failed, tn, Waiting } from "../ui";

export function GeneralPage() {
  keepPresets();
  const own = () => presets()?.filter(preset => preset.own) ?? [];
  async function remove(preset: Preset) {
    try {
      await callAction("presets.remove", { preset: preset.id });
      await loadPresets();
      const { name, locale, instructions, glossary, samples } = preset;
      pushToast(t("presetRemoved", { name }), "success", { label: t("undo"), run: () => void callAction("presets.create", { name, locale, instructions, glossary, ...(samples.length ? { samples } : {}) }).then(loadPresets).catch(sayError) });
    } catch (cause) { sayError(cause); }
  }
  return (
    <div class="page narrow">
      <header class="place"><h1>{t("settings")}</h1></header>
      <AccountSettings />
      <section class="setting" id="presets">
        <h2>{t("presetsTitle")}</h2>
        <p class="hint">{t("presetsText")}</p>
        <Show when={presets()} fallback={<Show when={presetsError()} fallback={<Waiting lines={3} />}><Failed what={presetsError()} retry={() => void loadPresets().catch(() => {})} /></Show>}>
          <ul class="own-presets">
            <For each={own()} keyed={preset => preset.id}>{preset => (
              <li>
                <div>
                  <h3>{presetTitle(preset())}</h3>
                  <Show when={preset().samples[1]}>{sample => <p class="said" lang={preset().locale} dir="auto">{sample()}</p>}</Show>
                  <p class="hint">{[nameOf(preset().locale.replace(/-x-.*$/, "")), preset().author].filter(Boolean).join(", ")}</p>
                </div>
                <div class="actions">
                  <button type="button" onClick={() => go(makeUrl(preset().id))}>{t("change")}</button>
                  <button type="button" class="danger-quiet" onClick={() => void remove(preset())}>{t("delete")}</button>
                </div>
              </li>
            )}</For>
          </ul>
          <div class="actions"><button type="button" class={own().length ? "" : "primary"} onClick={() => go(makeUrl())}>{t("presetNew")}</button></div>
          <p class="hint">{tn("presetsBuiltIn", presets()!.length - own().length)}</p>
        </Show>
        <PresetMaker />
      </section>
    </div>
  );
}
