/** Every app in one place. The menu only names them; here is what each of them speaks and how it is doing. */
import { createMemo, For, Show } from "solid-js";
import { loosely } from "../../shared/texts";
import { AppName } from "../app-parts";
import { loadWorkspace, workspace, workspaceError, type ProjectState } from "../data";
import { t } from "../i18n";
import { toLook } from "../report";
import { go, projectUrl, route, withQuery } from "../router";
import { Failed, Icon, projectName, tn, Waiting } from "../ui";
import { ConnectPage } from "./connect";
import { spoken } from "./today";

type Fact = { kind: "failed" | "look" | "plain" | "fine"; text: string };
/** What there is to say about an app, what is wrong first. */
function factsOf(project: ProjectState): Fact[] {
  const failed = project.languages.filter(language => language.problem && !language.run), others = project.languages.filter(language => !failed.includes(language));
  const sum = (languages: typeof others, count: (language: (typeof others)[number]) => number) => languages.reduce((all, language) => all + count(language), 0);
  const look = sum(others, language => (language.run ? 0 : toLook(language))), missing = sum(others, language => (language.run ? 0 : language.missing));
  const facts: (Fact | false)[] = [
    Boolean(project.problem) && { kind: "failed", text: t("gitTrouble") },
    failed.length > 0 && { kind: "failed", text: tn("aiTrouble", sum(failed, language => language.missing)) },
    look > 0 && { kind: "look", text: tn("statusLook", look) },
    others.some(language => language.run) && { kind: "plain", text: t("aiWriting") },
    missing > 0 && { kind: "plain", text: tn("statusMissing", missing) },
    project.texts === null && { kind: "plain", text: t("fetchTitle") },
    project.texts !== null && !project.languages.length && { kind: "plain", text: t("noLanguageTitle") },
  ];
  const found = facts.filter(fact => fact !== false);
  return found.length ? found : [{ kind: "fine", text: t("quietTitle") }];
}

export function AppsPage() {
  const query = () => route().query.get("q") ?? "";
  const shown = createMemo(() => { const seen = new RegExp(loosely(query().trim())); return (workspace()?.projects ?? []).filter(project => seen.test(projectName(project.project).toLowerCase())); });
  return (
    <Show when={workspace()} fallback={<Show when={workspaceError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={workspaceError()} retry={() => void loadWorkspace()} /></div></Show>}>
      <Show when={workspace()!.projects.length} fallback={<ConnectPage first />}>
        <div class="page apps">
          <header class="place">
            <h1>{t("allApps")}</h1>
            <div class="place-tools"><a class="button" href="/connect"><Icon name="plus" size={13} />{t("connectShort")}</a></div>
          </header>
          <Show when={workspace()!.projects.length > 10}>
            <label class="find"><Icon name="search" /><input
              type="search" value={query()} placeholder={t("findApp")} aria-label={t("findApp")} autocomplete="off" onInput={event => go(withQuery({ q: event.currentTarget.value || undefined }), { replace: true })}
              onKeyDown={event => { const [first] = shown(); if (event.key === "Enter" && first && query()) go(projectUrl(first.project)); }}
            /></label>
          </Show>
          <ul class="app-rows">
            <For each={shown()} keyed={project => project.project} fallback={<li class="hint">{t("nothingFound", { query: query() })}</li>}>{project => (
              <li><a href={projectUrl(project().project)}>
                <span><AppName project={project().project} /></span>
                <span class="app-speaks">{spoken(project().languages)}<Show when={project().texts !== null}><small>{tn("unreadCount", project().texts!)}</small></Show></span>
                <span class="app-facts"><For each={factsOf(project()).slice(0, 2)}>{fact => <span data-kind={fact.kind}>{fact.text}</span>}</For></span>
                <Icon name="chevron" />
              </a></li>
            )}</For>
          </ul>
        </div>
      </Show>
    </Show>
  );
}
