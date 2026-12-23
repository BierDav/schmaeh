/** The head of every page inside a project: where am I, and what else is here. */
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { languageOf, loadWorkspace, projectOf, workspace } from "../data";
import { t } from "../i18n";
import { callAction, pushToast } from "../live";
import { waiting } from "../report";
import { go, lastPlace, projectUrl, route, voiceUrl } from "../router";
import { sayError } from "../text-actions";
import { Dialog, Icon, Menu, Notice, projectName, Sign } from "../ui";

export async function bringBack(project: string, locale: string, name: string) {
  try {
    await callAction("languages.describe", { project, locale });
    await loadWorkspace();
    pushToast(t("languageBack", { name }), "success");
  } catch (cause) { sayError(cause); }
}

/** What an address shows whose language does not exist, or not any more. */
export function NoLanguage(props: { project: string; locale: string }) {
  const removed = () => projectOf(props.project)?.removed.find(item => item.locale === props.locale);
  return (
    <div class="page">
      <Notice
        title={removed() ? t("languageGone", { name: removed()!.name }) : t("noLanguage", { name: props.locale, project: projectName(props.project) })}
        action={
          <>
            <Show when={removed()}>{item => <button type="button" class="primary" onClick={() => void bringBack(props.project, item().locale, item().name)}>{t("bringBack")}</button>}</Show>
            <a class={["button", { primary: !removed() }]} href={projectUrl(props.project)}>{t("toProject", { project: projectName(props.project) })}</a>
          </>
        }
      >{removed() ? t("languageGoneText") : t("noLanguageHere")}</Notice>
    </div>
  );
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
      go(projectUrl(project));
      await loadWorkspace();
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
          {t("texts")}<Show when={language() && waiting(workspace()!, props.project, language()!)}>{amount => <span class="badge">{amount()}</span>}</Show>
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
