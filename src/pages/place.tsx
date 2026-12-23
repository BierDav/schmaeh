/** The head of every page inside a project: where am I, and what else is here. */
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { languageOf, loadWorkspace } from "../data";
import { t } from "../i18n";
import { callAction, pushToast } from "../live";
import { waiting } from "../report";
import { go, lastPlace, projectUrl, route, voiceUrl } from "../router";
import { sayError } from "../text-actions";
import { Dialog, Icon, Menu, projectName, Sign } from "../ui";

export async function bringBack(project: string, locale: string, name: string) {
  try {
    await callAction("languages.describe", { project, locale });
    await loadWorkspace();
    pushToast(t("languageBack", { name }), "success");
  } catch (cause) { sayError(cause); }
}

export function LanguageHead(props: { project: string; locale: string; children?: JSX.Element }) {
  const [removing, setRemoving] = createSignal(false, { ownedWrite: true });
  const language = () => languageOf(props.project, props.locale);
  const name = () => language()?.name ?? props.locale;
  const onVoice = () => route().parts[3] === "voice";
  const remove = async () => {
    const [project, locale, called] = [props.project, props.locale, name()];
    setRemoving(false);
    try {
      await callAction("languages.remove", { project, locale });
      await loadWorkspace();
      go(projectUrl(project));
      pushToast(t("languageRemoved", { name: called }), "success", { label: t("bringBack"), run: () => void bringBack(project, locale, called) });
    } catch (cause) { sayError(cause); }
  };
  return (
    <header class="place">
      <div class="place-name">
        <Sign project={props.project} link />
        <h1>{name()}</h1>
      </div>
      <nav class="tabs" aria-label={name()}>
        <a href={lastPlace(props.project, props.locale)} aria-current={onVoice() ? undefined : "page"}>
          {t("texts")}<Show when={language() && waiting(language()!)}>{amount => <span class="badge">{amount()}</span>}</Show>
        </a>
        <a href={voiceUrl(props.project, props.locale)} aria-current={onVoice() ? "page" : undefined}>{t("voice")}</a>
      </nav>
      <div class="place-tools">
        {props.children}
        <Menu label={t("more")} button={<Icon name="more" />} class="to-right">
          <button type="button" onClick={() => setRemoving(true)}>{t("removeLanguage")}</button>
        </Menu>
      </div>
      <Dialog open={removing()} title={t("removeTitle", { name: name(), project: projectName(props.project) })} confirm={t("removeConfirm")} danger onConfirm={() => void remove()} onClose={() => setRemoving(false)}>
        <p>{t("removeText", { name: name() })}</p>
        <p>{t("removeKept")}</p>
      </Dialog>
    </header>
  );
}
