/** One app: what it needs, which languages it speaks, what happened. */
import { createMemo, createSignal, For, Show } from "solid-js";
import { AppIcon } from "../app-parts";
import { loadWorkspace, projectOf, refreshWorkspace, workspace, workspaceError, type LanguageState, type ProjectState } from "../data";
import { languageName, region, t } from "../i18n";
import { callAction } from "../live";
import { problemText } from "../problems";
import { reportOf, toLook, untouched } from "../report";
import { lastPlace, newLanguageUrl, roundUrl, settingsUrl, sourceUrl, textsUrl, voiceUrl } from "../router";
import { sayError } from "../text-actions";
import { Failed, Icon, Notice, Progress, projectName, tn, Waiting, when } from "../ui";
import { bringBack } from "./place";
import { fetchTexts, Items, Lately, reconnect, translate } from "./today";

const writes = { ownedWrite: true };
type Job = { id: string; reused_keys: number; rewrites: boolean; locale: string; locale_name: string; status: string; total_keys: number; completed_keys: number; failed_keys: number; problem?: string | null; started_at: string; logs?: { ts: string; level: string; msg: string }[] };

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

/** One language: how it sounds, how far it is, and the one or two things to do about it. */
function LanguageRow(props: { project: ProjectState; language: LanguageState; /** One of so many that a solid button in each would only be noise. */ many: boolean }) {
  const [busy, setBusy] = createSignal(false, writes);
  const place = () => ({ project: props.project, language: props.language });
  const at = () => [props.project.project, props.language.locale] as const;
  const total = () => props.project.texts ?? 0;
  const done = () => Math.max(0, total() - props.language.missing);
  const why = () => (props.language.problem && !props.language.run ? problemText(props.language.problem.code) : undefined);
  /** A run through all languages takes them one after the other. */
  const queued = () => !props.language.run && props.language.queued && untouched(props.language) > 0;
  const start = () => { setBusy(true); void translate([place()], true).finally(() => setBusy(false)); };
  const stop = async () => { try { await callAction("jobs.cancel", { project: props.project.project, job: props.language.run!.id }); refreshWorkspace(); } catch (cause) { sayError(cause); } };
  const facts = createMemo((): { text: string; to: string; look?: boolean }[] => {
    const { language } = props, [project, locale] = at();
    return [
      { text: t("statusWritten", { done: done(), total: total() }), to: textsUrl(project, locale) },
      ...(language.unseen ? [{ text: tn("statusUnread", language.unseen), to: textsUrl(project, locale, { show: "unread" }) }] : []),
      ...(language.oldVoice ? [{ text: tn("statusOldVoice", language.oldVoice), to: voiceUrl(project, locale) }] : []),
      ...(toLook(language) ? [{ text: tn("statusLook", toLook(language)), to: textsUrl(project, locale, { show: "look" }), look: true }] : []),
    ];
  });
  return (
    <li class="tongue">
      <div class="tongue-what">
        <h3><a href={lastPlace(...at())}>{props.language.name}</a></h3>
        <Show when={why()}>{reason => (
          <div class="tongue-trouble">
            <p><span class="badge failed" aria-hidden="true">!</span>{tn("aiTrouble", props.language.missing)}</p>
            <p>{reason().what} {t("happenedAt", { when: when(props.language.problem!.at) })} {reason().todo}</p>
          </div>
        )}</Show>
        <a class="tongue-voice" href={voiceUrl(...at())} title={t("voice")}><span>{props.language.voice || t("voiceNone")}</span><Icon name="edit" size={14} /></a>
        <Show when={props.language.run} fallback={
          <div class="tongue-state">
            <span class="coverage" aria-hidden="true"><span style={{ width: `${total() ? (done() / total()) * 100 : 0}%` }} /></span>
            <p><For each={facts()}>{fact => <a href={fact.to} data-look={fact.look ? "" : undefined}>{fact.text}</a>}</For></p>
            <Show when={queued()}><p><span><strong>{t("aiNext")}</strong> {tn("aiNextWrites", untouched(props.language))}</span></p></Show>
          </div>
        }>
          {run => (
            <div class="tongue-state">
              <Progress done={run().done} total={run().total} label={t("aiWriting")} />
              <p><span><strong>{t("aiWriting")}</strong> {t("aiWritingDone", { done: run().done, total: run().total })}</span></p>
            </div>
          )}
        </Show>
      </div>
      <div class="actions">
        <Show when={!props.language.run} fallback={<button type="button" onClick={() => void stop()}>{t("stop")}</button>}>
          <Show when={toLook(props.language)}>{amount => <a class="button primary" href={roundUrl(...at(), "look")}>{tn("lookHere", amount())}</a>}</Show>
          <Show when={why()?.help === "account"}><a class="button primary" href="/settings#ai">{t("openAiSettings")}</a></Show>
          <Show when={untouched(props.language) && !queued()}>
            <button type="button" class={props.many || toLook(props.language) || why()?.help === "account" ? "" : "primary"} disabled={busy()} onClick={start}>{why() ? t("tryAgain") : tn("letAiWrite", untouched(props.language))}</button>
            <a class="button plain" href={roundUrl(...at(), "missing")}>{t("writeYourself")}</a>
          </Show>
          <Show when={!toLook(props.language) && !untouched(props.language)}><a class="button" href={textsUrl(...at())}>{t("openTexts")}</a></Show>
        </Show>
      </div>
    </li>
  );
}

/** With more languages than this, the ones with something to do come first and the finished ones are only names. */
const MANY = 8;
const open = (language: LanguageState) => Boolean(language.run || language.queued || language.problem || language.missing || toLook(language));

function Languages(props: { project: ProjectState }) {
  const many = () => props.project.languages.length > MANY;
  const listed = createMemo(() => (many() ? props.project.languages.filter(open) : props.project.languages));
  const finished = createMemo(() => (many() ? props.project.languages.filter(language => !open(language)) : []));
  return (
    <section class="languages">
      <header>
        <h2>{t("languages")}</h2>
        <Show when={props.project.texts !== null}><a class={["button", { primary: !props.project.languages.length }]} href={newLanguageUrl(props.project.project)}><Icon name="plus" size={13} />{t("addLanguage")}</a></Show>
      </header>
      <ul class="tongues" data-many={many() ? "" : undefined}>
        <For each={listed()} keyed={language => language.locale} fallback={<Show when={!many()}><li class="hint">{props.project.texts === null ? t("languagesLater") : t("languagesNone")}</li></Show>}>
          {language => <LanguageRow project={props.project} language={language()} many={many()} />}
        </For>
        <Show when={finished().length}>
          <li class="finished">
            <h3>{tn("finishedLanguages", finished().length)}</h3>
            <ul>
              <For each={finished()} keyed={language => language.locale}>{language => (
                <li><a href={lastPlace(props.project.project, language().locale)}><span>{language().name}</span><Show when={language().unseen}>{amount => <small>{tn("notReadYet", amount())}</small>}</Show></a></li>
              )}</For>
            </ul>
          </li>
        </Show>
        <Show when={props.project.texts !== null}>
          <li class="aside"><span><strong>{languageName(props.project.sourceLocale)}</strong> {t("sourceRow")}</span><a href={sourceUrl(props.project.project)}>{t("openTexts")}</a></li>
        </Show>
        <For each={props.project.removed}>{language => (
          <li class="aside"><span>{t("removedNote", { name: language.name })}</span><button type="button" class="link" onClick={() => void bringBack(props.project.project, language.locale, language.name)}>{t("bringBack")}</button></li>
        )}</For>
      </ul>
    </section>
  );
}

export function ProjectPage(props: { project: string }) {
  const project = () => projectOf(props.project);
  const report = createMemo(() => { const data = workspace(); return data && reportOf(data, props.project); });
  const [fetching, setFetching] = createSignal(false, writes);
  /** Whatever belongs to one language is said there; only what concerns the whole app comes first. */
  const whole = createMemo(() => report()?.needsYou.filter(item => item.kind === "git" || item.kind === "empty") ?? []);
  /** Where AI writes what is missing, the button that fetches also starts it, so say how much of that is waiting already. */
  const willWrite = () => (project()!.schedule.translates ? 1 : 0) * project()!.languages.reduce((sum, language) => sum + (language.run || language.queued ? 0 : untouched(language)), 0);
  const repoUrl = () => `${project()!.host.replace(/\/+$/, "")}/${project()!.owner}/${project()!.repo}`;
  return (
    <Show when={workspace()} fallback={<Show when={workspaceError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={workspaceError()} retry={() => void loadWorkspace()} /></div></Show>}>
      <Show when={project()} fallback={
        <div class="page">
          <Show when={workspace()!.disconnected.find(item => item.project === props.project)} fallback={<Notice title={t("noProject", { name: projectName(props.project) })} action={<a class="button primary" href="/">{t("toToday")}</a>}>{t("noProjectText")}</Notice>}>
            {gone => (
              <Notice title={t("disconnected", { project: projectName(props.project) })} action={<><button type="button" class="primary" onClick={() => void reconnect(props.project)}>{t("bringBack")}</button><a class="button" href="/">{t("toToday")}</a></>}>
                {gone().languages.length ? t("goneKept", { languages: gone().languages.map(item => item.name).join(", ") }) : t("goneKeptNone")}
              </Notice>
            )}
          </Show>
        </div>
      }>
        {item => (
          <div class="page project">
            <div class="report">
              <header class="head">
                <h1><AppIcon project={props.project} />{projectName(props.project)}</h1>
                <p class="facts">
                  <Show when={item().texts !== null} fallback={t("factsNever", { repo: `${item().owner}/${item().repo}` })}>
                    {tn("facts", item().texts!, { when: when(item().fetchedAt) })}
                  </Show>{" "}
                  <a href={repoUrl()} target="_blank" rel="noreferrer">{item().owner}/{item().repo}</a>
                </p>
                <div class="actions">
                  <Show when={item().texts !== null}>
                    <button type="button" disabled={fetching() || item().fetching} onClick={() => { setFetching(true); void fetchTexts(item()).finally(() => setFetching(false)); }}>{fetching() || item().fetching ? t("fetching") : item().languages.length && item().schedule.translates ? t("fetchNewAndTranslate") : t("fetchNew")}</button>
                  </Show>
                  <a class="button" href={settingsUrl(props.project)}><Icon name="settings" />{t("settings")}</a>
                </div>
                <Show when={willWrite()}>{amount => <p class="hint">{tn("fetchWrites", amount())}</p>}</Show>
              </header>
              <Items items={whole()} named={false} />
              <Show when={item().languages.length && !report()!.needsYou.length && !report()!.setAside.length && !report()!.running.length}><p class="all-fine"><Icon name="check" />{t("projectFine")}</p></Show>
              <Languages project={item()} />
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
