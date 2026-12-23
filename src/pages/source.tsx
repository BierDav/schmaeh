/** What the app itself says, for whoever wants to read it before there is a translation. */
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { Catalog } from "../../packages/client/src/protocol";
import { matchSeen, partsOf, type Text } from "../../shared/texts";
import { projectOf } from "../data";
import { languageName, t, tx } from "../i18n";
import { callAction } from "../live";
import { newLanguageUrl, route, go, textsUrl, withQuery } from "../router";
import { Choice, Failed, Icon, Notice, projectName, Said, Sign, Waiting } from "../ui";
import { fetchTexts } from "./today";
import { partTitle } from "../words";

const writes = { ownedWrite: true };
type Line = { key: string; kind: Text["kind"]; source: string };

export function SourcePage(props: { project: string }) {
  const project = () => projectOf(props.project);
  const [lines, setLines] = createSignal<Line[] | undefined>(undefined, writes);
  const [failed, setFailed] = createSignal("", writes);
  const query = () => route().query.get("q") ?? "";
  async function load() {
    setFailed("");
    try {
      const latest: { catalog: string } = await callAction("projects.latest", { project: props.project });
      const catalog: Catalog = await callAction("catalogs.get", { project: props.project, catalog: latest.catalog });
      setLines(Object.entries(catalog.entries).flatMap(([key, entry]) => (entry.kind === "local" ? [] : [{ key, kind: entry.kind, source: entry.source }])).sort((a, b) => (a.key < b.key ? -1 : 1)));
    } catch (cause) { setFailed(cause instanceof Error ? cause.message : t("unexpectedError")); }
  }
  // Follows every fetch, because that is when the app's texts change.
  createEffect(() => (project()?.texts === null ? undefined : `${props.project} ${project()?.fetchedAt}`), ready => { if (ready) void load(); });
  const groups = createMemo(() => {
    const parts = partsOf((lines() ?? []).map(line => line.key)), result = new Map<string, Line[]>();
    for (const line of lines() ?? []) {
      if (query().trim() && matchSeen(line.kind, line.source, query()) < 0.5) continue;
      const part = parts.get(line.key) ?? "";
      result.set(part, [...result.get(part) ?? [], line]);
    }
    return [...result];
  });
  const [into, setInto] = createSignal("", writes);
  /** The language a text opens in. */
  const first = () => project()?.languages.find(item => item.locale === into()) ?? project()?.languages[0];
  return (
    <div class="page source">
      <header class="place"><div class="place-name"><Sign project={props.project} link /><h1>{languageName(project()?.sourceLocale ?? "en")}</h1></div></header>
      <p class="lead">{t("sourceLead", { project: projectName(props.project) })}</p>
      <Show when={first()}>{language => <p class="source-into">{tx("sourceInto", { language: <Choice label={t("sourceIntoLabel")} value={language().locale} options={project()!.languages.map((item): [string, string] => [item.locale, item.name])} onChoose={setInto} /> })}</p>}</Show>
      <Show when={project()?.texts !== null} fallback={
        <Notice title={t("fetchTitle")} action={<button type="button" class="primary" onClick={() => void fetchTexts(project()!)}>{t("fetchAction")}</button>}>{t("fetchText")}</Notice>
      }>
        <Show when={lines()} fallback={<Show when={failed()} fallback={<Waiting lines={8} />}><Failed what={failed()} retry={() => void load()} /></Show>}>
          <label class="find"><Icon name="search" /><input type="search" value={query()} placeholder={t("findHere")} aria-label={t("findHere")} onInput={event => go(withQuery({ q: event.currentTarget.value || undefined }), { replace: true })} /></label>
          <For each={groups()} fallback={<Notice title={query() ? t("nothingFound", { query: query() }) : t("noTexts")} />}>{([part, texts]) => (
            <section class="source-part">
              <h2>{part ? partTitle(part) : t("otherTexts")}</h2>
              <ul>
                <For each={texts}>{line => (
                  <li><Show when={first()} fallback={<Said kind={line.kind} value={line.source} lang={project()?.sourceLocale} />}>
                    {language => <a href={textsUrl(props.project, language().locale, { text: line.key })}><Said kind={line.kind} value={line.source} lang={project()?.sourceLocale} /></a>}
                  </Show></li>
                )}</For>
              </ul>
            </section>
          )}</For>
          <Show when={!project()?.languages.length}><div class="actions"><a class="button primary" href={newLanguageUrl(props.project)}>{t("addLanguage")}</a></div></Show>
        </Show>
      </Show>
    </div>
  );
}
