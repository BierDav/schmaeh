/** One app: what it needs, which languages it speaks, what happened. */
import { createMemo, createSignal, For, Show } from "solid-js";
import { loadWorkspace, projectOf, workspace, workspaceError, type LanguageState, type ProjectState } from "../data";
import { languageName, region, t } from "../i18n";
import { callAction } from "../live";
import { problemText } from "../problems";
import { reportOf, toLook, untouched } from "../report";
import { lastPlace, newLanguageUrl, settingsUrl, sourceUrl, voiceUrl } from "../router";
import { Failed, Icon, Notice, projectName, Sign, tn, Waiting, when } from "../ui";
import { bringBack } from "./place";
import { fetchTexts, Items, Lately, Running } from "./today";

const writes = { ownedWrite: true };
type Job = { id: string; reused_keys: number; rewrites: boolean; locale: string; locale_name: string; status: string; total_keys: number; completed_keys: number; failed_keys: number; problem?: string | null; started_at: string; logs?: { ts: string; level: string; msg: string }[] };

export function LanguageStatus(props: { language: LanguageState }) {
  const parts = () => {
    const { language } = props;
    const result: string[] = [];
    if (language.run) return t("statusWriting", { done: language.run.done, total: language.run.total });
    if (toLook(language)) result.push(tn("statusLook", toLook(language)));
    if (untouched(language)) result.push(tn("statusMissing", untouched(language)));
    if (language.unseen) result.push(tn("statusUnread", language.unseen));
    if (language.oldVoice) result.push(tn("statusOldVoice", language.oldVoice));
    return result.join(", ") || t("statusFine");
  };
  return <>{parts()}</>;
}

/** What AI did, run by run, for whoever wants to know exactly. */
function Runs(props: { project: string }) {
  const [jobs, setJobs] = createSignal<Job[] | undefined>(undefined, writes);
  const [open, setOpen] = createSignal<Job | undefined>(undefined, writes);
  const [failed, setFailed] = createSignal("", writes);
  const load = async () => {
    setFailed("");
    try { setJobs((await callAction("jobs.list", { project: props.project })).jobs); } catch (cause) { setFailed(cause instanceof Error ? cause.message : t("unexpectedError")); }
  };
  const inspect = async (job: Job) => {
    if (open()?.id === job.id) { setOpen(undefined); return; }
    try { setOpen((await callAction("jobs.get", { project: props.project, job: job.id })).job); } catch (cause) { setFailed(cause instanceof Error ? cause.message : t("unexpectedError")); }
  };
  return (
    <details class="more" onToggle={event => { if (event.currentTarget.open && !jobs()) void load(); }}>
      <summary>{t("runsTitle")}<Icon name="down" size={12} /></summary>
      <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
      <Show when={jobs()} fallback={<Show when={!failed()}><Waiting lines={3} /></Show>}>
        {list => (
          <ul class="runs">
            <For each={list()} fallback={<li class="hint">{t("latelyEmpty")}</li>}>{job => (
              <li>
                <button type="button" class="link" aria-expanded={open()?.id === job.id ? "true" : "false"} onClick={() => void inspect(job)}>
                  {job.locale_name || job.locale}, {when(job.started_at)}
                </button>
                <span class="hint"> {[tn(job.rewrites ? "ranRewrote" : "ranWrote", job.completed_keys - job.reused_keys), job.reused_keys ? tn("runCarried", job.reused_keys) : "", job.failed_keys ? tn("ranMissed", job.failed_keys) : ""].filter(Boolean).join(", ")}.{job.problem ? ` ${problemText(job.problem).what}` : ""}</span>
                <Show when={open()?.id === job.id}><ol class="run-log"><For each={open()?.logs ?? []}>{entry => <li><time datetime={entry.ts}>{new Date(entry.ts).toLocaleTimeString(region())}</time>{entry.msg}</li>}</For></ol></Show>
              </li>
            )}</For>
          </ul>
        )}
      </Show>
    </details>
  );
}

function Languages(props: { project: ProjectState }) {
  return (
    <section class="languages">
      <header><h2>{t("languages")}</h2><Show when={props.project.texts !== null}><a class="button" href={newLanguageUrl(props.project.project)}><Icon name="plus" size={13} />{t("addLanguage")}</a></Show></header>
      <ul class="language-rows">
        <Show when={props.project.texts !== null}>
          <li>
            <a class="language" href={sourceUrl(props.project.project)}><strong>{languageName(props.project.sourceLocale)}</strong><span>{t("sourceRow")}</span></a>
          </li>
        </Show>
        <For each={props.project.languages} fallback={<li class="hint">{props.project.texts === null ? t("languagesLater") : t("languagesNone")}</li>}>{language => (
          <li>
            <a class="language" href={lastPlace(props.project.project, language.locale)}>
              <strong>{language.name}</strong>
              <span data-look={toLook(language) && !language.run ? "" : undefined}><LanguageStatus language={language} /></span>
            </a>
            <span class="coverage" role="img" aria-label={t("coverage", { done: (props.project.texts ?? 0) - language.missing, total: props.project.texts ?? 0 })}>
              <span style={{ width: `${props.project.texts ? ((props.project.texts - language.missing) / props.project.texts) * 100 : 0}%` }} />
            </span>
            <a class="button plain" href={voiceUrl(props.project.project, language.locale)}>{t("voice")}</a>
          </li>
        )}</For>
        <For each={props.project.removed}>{language => (
          <li class="removed"><span>{t("removedNote", { name: language.name })}</span><button type="button" class="link" onClick={() => void bringBack(props.project.project, language.locale, language.name)}>{t("bringBack")}</button></li>
        )}</For>
      </ul>
    </section>
  );
}

export function ProjectPage(props: { project: string }) {
  const project = () => projectOf(props.project);
  const report = createMemo(() => { const data = workspace(); return data && reportOf(data, props.project); });
  const [fetching, setFetching] = createSignal(false, writes);
  const nothing = () => report() && !report()!.needsYou.length && !report()!.running.length && project()!.languages.length > 0;
  const repoUrl = () => `${project()!.host.replace(/\/+$/, "")}/${project()!.owner}/${project()!.repo}`;
  return (
    <Show when={workspace()} fallback={<Show when={workspaceError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={workspaceError()} retry={() => void loadWorkspace()} /></div></Show>}>
      <Show when={project()} fallback={<div class="page"><Notice title={t("noProject", { name: projectName(props.project) })} action={<a class="button primary" href="/">{t("toToday")}</a>}>{t("noProjectText")}</Notice></div>}>
        {item => (
          <div class="page project">
            <div class="report">
              <header class="head">
                <h1><Sign project={props.project} large /></h1>
                <p class="facts">
                  <Show when={item().texts !== null} fallback={t("factsNever", { repo: `${item().owner}/${item().repo}` })}>
                    {tn("facts", item().texts!, { when: when(item().fetchedAt) })}
                  </Show>{" "}
                  <a href={repoUrl()} target="_blank" rel="noreferrer">{item().owner}/{item().repo}</a>
                </p>
                <div class="actions">
                  <Show when={item().texts !== null}>
                    <button type="button" disabled={fetching() || item().fetching} onClick={() => { setFetching(true); void fetchTexts(item()).finally(() => setFetching(false)); }}>{fetching() || item().fetching ? t("fetching") : item().languages.length ? t("fetchNewAndTranslate") : t("fetchNew")}</button>
                  </Show>
                  <a class="button" href={settingsUrl(props.project)}><Icon name="settings" />{t("settings")}</a>
                </div>
              </header>
              <Show when={report()!.running.length}><ul class="items"><For each={report()!.running} keyed={place => place.language.run!.id}>{place => <Running place={place()} />}</For></ul></Show>
              <Items items={report()!.needsYou} sign={false} />
              <Show when={nothing()}><p class="all-fine"><Icon name="check" />{t("projectFine")}</p></Show>
              <Languages project={item()} />
              <Show when={report()!.setAside.length}>
                <details class="aside"><summary>{tn("asideTitle", report()!.setAside.length)} <Icon name="down" size={12} /></summary><Items items={report()!.setAside} sign={false} aside /></details>
              </Show>
            </div>
            <aside class="side" aria-label={t("latelyTitle")}>
              <h2>{t("latelyTitle")}</h2>
              <Lately items={workspace()!.lately.filter(entry => entry.project === props.project).slice(0, 8)} />
              <Runs project={props.project} />
            </aside>
          </div>
        )}
      </Show>
    </Show>
  );
}
