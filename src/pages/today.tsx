import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { plain, type Text } from "../../shared/texts";
import { actionUrl, callAction, pushToast } from "../live";
import { AppName } from "../app-parts";
import { auth, languageOf, loadWorkspace, refreshWorkspace, unsentTexts, unsentVoices, type UnsentVoice, workspace, workspaceError, type Happening, type ProjectState } from "../data";
import { reasonFor } from "../desk";
import { t } from "../i18n";
import { shownName } from "../languages";
import { problemText } from "../problems";
import { extentOf, gather, reportOf, untouched, type Group, type Item, type Place } from "../report";
import { go, newLanguageUrl, projectUrl, roundUrl, settingsUrl, textsUrl, voiceUrl } from "../router";
import { sayError } from "../text-actions";
import { Dialog, Failed, Icon, Progress, projectName, Said, tn, Waiting, when } from "../ui";
import { ConnectPage } from "./connect";
import { bringBack } from "./place";

const writes = { ownedWrite: true };
const kindOf = (value: string): Text["kind"] => (/\{\w+, (plural|select)/.test(value) ? "icu" : /\{\{/.test(value) ? "template" : "text");

/** The way back from starting AI, offered where it was started. */
export const stopping = (places: { project: string; locale: string }[]) => ({
  label: t("stop"),
  during: () => places.some(({ project, locale }) => Boolean(languageOf(project, locale)?.run)),
  run: () => void (async () => {
    try {
      await loadWorkspace();
      await Promise.all(places.map(({ project, locale }) => { const run = languageOf(project, locale)?.run; return run && callAction("jobs.cancel", { project, job: run.id }); }));
      refreshWorkspace();
    } catch (cause) { sayError(cause); }
  })(),
});

/** [quiet] where the screen itself shows that AI has started and offers to stop it. */
export async function translate(places: Place[], quiet = false) {
  try {
    const targets = places.map(({ project, language }) => ({ project: project.project, locale: language.locale }));
    await Promise.all(targets.map(target => callAction("languages.translate", target)));
    if (!quiet) pushToast(tn("aiStarted", places.reduce((sum, place) => sum + place.language.missing, 0)), "success", stopping(targets));
    // The agent takes a moment to appear.
    setTimeout(refreshWorkspace, 400);
  } catch (cause) { sayError(cause); }
}

/** Brings back an app that was disconnected, with its repository, languages and settings. */
export async function reconnect(project: string) {
  try {
    await callAction("projects.reconnect", { project });
    await loadWorkspace();
    go(projectUrl(project));
    pushToast(t("reconnected", { project: projectName(project) }), "success");
  } catch (cause) { sayError(cause); }
}

/** Fetches somebody asked for, with what was known before. They go on in the background, and even "nothing new" is an answer. */
const [asked, setAsked] = createSignal<Record<string, { at: string | null; news?: string; failed?: string | null }>>({}, writes);
const newsOf = (project: string) => workspace()?.lately.find(item => item.what === "fetched" && item.project === project)?.id;

export function answerFetches() {
  createEffect(() => {
    const open = asked();
    return (workspace()?.projects ?? []).filter(({ project, fetching, fetchedAt, problem }) => open[project] && !fetching && (fetchedAt !== open[project].at || (problem && problem.at !== open[project].failed)));
  }, done => {
    for (const { project, texts, fetchedAt, problem, owner, repo } of done) {
      const before = asked()[project];
      if (!before) continue;
      setAsked(all => Object.fromEntries(Object.entries(all).filter(([name]) => name !== project)));
      if (fetchedAt === before.at) pushToast(problemText(problem!.code, { repo: `${owner}/${repo}` }).what, "error");
      else pushToast(newsOf(project) === before.news ? tn("nothingNew", texts ?? 0) : tn("appChanged", texts ?? 0), "success");
    }
  });
}

export async function fetchTexts(project: ProjectState) {
  try {
    if (project.languages.length) {
      setAsked(all => ({ ...all, [project.project]: { at: project.fetchedAt, news: newsOf(project.project), failed: project.problem?.at } }));
      await callAction("maintenance.fetch", { project: project.project });
    }
    else {
      const { entries }: { entries: number } = await callAction("projects.sync", { project: project.project });
      pushToast(tn("fetched", entries, { project: projectName(project.project) }), "success");
    }
    setTimeout(refreshWorkspace, 300);
  } catch (cause) { refreshWorkspace(); sayError(cause, `${project.owner}/${project.repo}`); }
}

const putAside = async (item: Item, amount?: number) => {
  try {
    await callAction("workspace.set-aside", { item: item.id, amount });
    await loadWorkspace();
    if (amount !== undefined) pushToast(t("putAside"), "success", { label: t("undo"), run: () => void putAside(item) });
  } catch (cause) { sayError(cause); }
};

export async function stopRun(project: string, job: string) {
  try { await callAction("jobs.cancel", { project, job }); refreshWorkspace(); } catch (cause) { sayError(cause); }
}

export function Running(props: { place: Place; named?: boolean }) {
  const run = () => props.place.language.run!;
  return (
    <li class="running">
      <p class="where"><Show when={props.named}><AppName project={props.place.project.project} link /></Show> {props.place.language.name}</p>
      <p><strong>{t("aiWriting")}</strong> {t("aiWritingDone", { done: run().done, total: run().total })}</p>
      <Progress done={run().done} total={run().total} label={t("aiWriting")} />
      <button type="button" class="link" onClick={() => void stopRun(props.place.project.project, run().id)}>{t("stop")}</button>
    </li>
  );
}

/** Something is wrong in an app right now, or may be. Everything else can wait. */
const urgent = (item: Item) => item.kind === "ai" || item.kind === "git" || item.kind === "look";

/** The names of a few languages, or how many there are. */
export const spoken = (languages: { name: string }[]) => (languages.length > 3 ? tn("languagesIn", languages.length) : languages.map(language => language.name).join(", "));

function ItemRow(props: { item: Item; named: boolean; aside?: boolean; /** Something else comes first. */ waits?: boolean }) {
  const [busy, setBusy] = createSignal(false, writes);
  const act = (task: () => Promise<unknown>) => { setBusy(true); void task().finally(() => setBusy(false)); };
  const later = () => (
    <button type="button" class="plain later" onClick={() => void putAside(props.item, props.aside ? undefined : extentOf(props.item))}>{props.aside ? t("bringBack") : t("notNow")}</button>
  );
  const heading = (project: string, language?: string) => (
    <p class="where"><Show when={props.named}><AppName project={project} link /></Show> {language}</p>
  );
  const item = props.item, main = props.waits ? "" : "primary";
  switch (item.kind) {
    case "ai": {
      const why = problemText(item.trouble.code), [only, more] = item.places;
      const parent = only!.project.languages.find(other => other.locale === only!.language.parentLocale);
      return (
        <li class="item" data-kind="trouble">
          <div class="wheres"><For each={gather(item.places)}>{group => heading(group.project.project, spoken(group.languages))}</For></div>
          <h3>{tn("aiTrouble", item.amount)}</h3>
          <p>{why.what} {t("happenedAt", { when: when(item.trouble.at) })} {more ? "" : parent ? t("seeInstead", { language: parent.name }) : t("seeEnglish")} {why.todo}</p>
          <div class="actions">
            <Show when={why.help === "account"} fallback={<button type="button" class="primary" disabled={busy()} onClick={() => act(() => translate(item.places))}>{t("tryAgain")}</button>}>
              <a class="button primary" href="/account#ai">{t("openAiSettings")}</a>
              <button type="button" disabled={busy()} onClick={() => act(() => translate(item.places))}>{t("tryAgain")}</button>
            </Show>
            <Show when={item.places.length === 1}><a class="button" href={roundUrl(item.places[0]!.project.project, item.places[0]!.language.locale, "missing")}>{t("writeYourself")}</a></Show>
            {later()}
          </div>
        </li>
      );
    }
    case "git": {
      const why = problemText(item.trouble.code, { repo: `${item.project.owner}/${item.project.repo}` });
      return (
        <li class="item" data-kind="trouble">
          {heading(item.project.project)}
          <h3>{t("gitTrouble")}</h3>
          <p>{why.what} {t("happenedAt", { when: when(item.trouble.at) })} {why.todo}</p>
          <div class="actions">
            <Show when={why.help === "signin"}><a class="button primary" href={actionUrl("auth.login")}>{t("signInAgain")}</a></Show>
            <Show when={why.help === "settings"}><a class="button primary" href={settingsUrl(item.project.project)}>{t("openProjectSettings")}</a></Show>
            <button type="button" class={why.help === "retry" ? "primary" : ""} disabled={busy()} onClick={() => act(() => fetchTexts(item.project))}>{t("tryAgain")}</button>
            {later()}
          </div>
        </li>
      );
    }
    case "look": {
      const { project, language } = item.place;
      return (
        <li class="item" data-kind="look">
          {heading(project.project, language.name)}
          <h3>{tn("lookTitle", item.amount)}</h3>
          <Show when={language.rejected}><p>{tn("lookMissing", language.rejected)}</p></Show>
          <Show when={language.examples.length}>
            <ul class="examples">
              <For each={language.examples.slice(0, 2)}>{example => (
                <li>
                  <a href={roundUrl(project.project, language.locale, "look", example.key)}>
                    <Said kind={kindOf(example.value)} value={example.value} lang={language.locale} quote />
                    <span>{reasonFor(example.concern)}</span>
                  </a>
                </li>
              )}</For>
            </ul>
          </Show>
          <div class="actions">
            <a class="button primary" href={roundUrl(project.project, language.locale, "look")}>{tn("lookAction", item.amount)}</a>
            {later()}
          </div>
        </li>
      );
    }
    case "empty":
      return (
        <li class="item" data-kind="start">
          {heading(item.project.project)}
          <h3>{t("fetchTitle")}</h3>
          <p>{t("fetchText")}</p>
          <div class="actions"><button type="button" class={main} disabled={busy()} onClick={() => act(() => fetchTexts(item.project))}>{busy() ? t("fetching") : t("fetchAction")}</button>{later()}</div>
        </li>
      );
    case "language":
      return (
        <li class="item" data-kind="start">
          {heading(item.project.project)}
          <h3>{t("noLanguageTitle")}</h3>
          <p>{tn("noLanguageText", item.project.texts ?? 0)}</p>
          <div class="actions"><a class={["button", main]} href={newLanguageUrl(item.project.project)}>{t("addLanguage")}</a>{later()}</div>
        </li>
      );
    case "gaps": {
      const { project, languages } = item, first = languages.slice(0, 4), more = languages.length - first.length;
      return (
        <li class="item" data-kind="missing">
          {heading(project.project)}
          <h3>{tn("gapsTitle", item.amount, { languages: spoken(languages) })}</h3>
          <p>{first.map(language => `${language.name} (${untouched(language).toLocaleString()})`).join(", ")}{more ? ` ${tn("andMore", more)}` : ""}</p>
          <div class="actions"><a class={["button", main]} href={projectUrl(project.project)}>{t("seeLanguages")}</a>{later()}</div>
        </li>
      );
    }
    case "missing": {
      const { project, language } = item.place;
      const parent = project.languages.find(other => other.locale === language.parentLocale);
      return (
        <li class="item" data-kind="missing">
          {heading(project.project, language.name)}
          <h3>{tn("missingTitle", item.amount, { language: language.name })}</h3>
          <p>{parent ? t("seeInstead", { language: parent.name }) : t("seeEnglish")}</p>
          <div class="actions">
            <button type="button" class={main} disabled={busy()} onClick={() => act(() => translate([item.place]))}>{t("letAi")}</button>
            <a class={["button", { plain: props.waits }]} href={roundUrl(project.project, language.locale, "missing")}>{t("writeYourself")}</a>
            {later()}
          </div>
        </li>
      );
    }
  }
}

export function Items(props: { items: Item[]; named: boolean; aside?: boolean }) {
  return <Show when={props.items.length}><ul class="items"><For each={props.items} keyed={item => `${item.id} ${item.amount}`}>{item => <>{ItemRow({ item: item(), named: props.named, aside: props.aside, waits: !urgent(item()) && props.items.some(urgent) })}</>}</For></ul></Show>;
}

export function Lately(props: { items: Happening[]; named?: boolean }) {
  const [asking, setAsking] = createSignal<Happening | undefined>(undefined, writes);
  const rewrote = () => { const item = asking(); return item?.what === "run" && item.rewrites; };
  const takeBack = async (item: Happening) => {
    setAsking(undefined);
    try {
      if (item.what === "run") {
        await callAction("jobs.undo", { project: item.project, job: item.id });
        pushToast(item.rewrites ? t("undone", { project: projectName(item.project) }) : t("undoneWritten"), "success");
      } else if (item.what === "text") {
        const { project, locale, key, value } = item;
        await callAction("texts.undo", { project, locale, key });
        pushToast(t("undone", { project: projectName(project) }), "success", { label: t("redo"), run: () => void (async () => {
          try {
            const { catalog }: { catalog: string } = await callAction("projects.latest", { project });
            await callAction("drafts.save", { project, catalog, locale, messages: { [key]: value }, reviewed: true });
            pushToast(t("nowLive", { project: projectName(project) }), "success");
            refreshWorkspace();
          } catch (cause) { sayError(cause); }
        })() });
      } else if (item.what === "language" && item.how === "removed") {
        await bringBack(item.project, item.locale, item.language);
      } else if (item.what === "language" && item.before) {
        const run = languageOf(item.project, item.locale)?.run;
        if (run) await callAction("jobs.cancel", { project: item.project, job: run.id });
        await callAction("languages.describe", { project: item.project, locale: item.locale, ...item.before });
        await loadWorkspace();
        if (item.how === "name") { pushToast(t("renamedBack", { name: item.before.name }), "success"); return; }
        const later = languageOf(item.project, item.locale)?.oldVoice ?? 0;
        const target = { project: item.project, locale: item.locale };
        // What AI wrote in the voice that was just taken back is still live, and only a rewrite changes that.
        if (later) pushToast(`${t("voiceBack", { name: item.language })}${run ? ` ${t("aiStoppedToo")}` : ""} ${tn("voiceBackTexts", later)}`, "success", { label: t("rewriteThem"), run: () => void (async () => {
          try { await callAction("languages.rewrite", target); pushToast(tn("rewriteStarted", later), "success", stopping([target])); setTimeout(refreshWorkspace, 400); } catch (cause) { sayError(cause); }
        })() });
        else pushToast(t("voiceBack", { name: item.language }), "success");
      }
      refreshWorkspace();
    } catch (cause) { sayError(cause); }
  };
  // Older changes can be taken back at the text itself, which shows what it said before.
  const recent = (item: Happening) => Date.now() - new Date(item.at).getTime() < 86_400_000;
  const latestOf = (item: Happening) => item.what === "text" && props.items.find(other => other.what === "text" && other.project === item.project && other.locale === item.locale && other.key === item.key) === item;
  const undoable = (item: Happening) => {
    if (item.what === "run") return item.undoable;
    if (item.what === "text") return latestOf(item);
    if (item.what !== "language" || (item.how !== "voice" && item.how !== "name" && item.how !== "removed")) return false;
    return props.items.find(other => other.what === "language" && other.project === item.project && other.locale === item.locale) === item;
  };
  const said = (item: Happening) => {
    switch (item.what) {
      case "language":
        if (item.how === "name") return t("renamedLately", { before: item.before?.name ?? "", name: item.language });
        if (item.undoes) return t("voiceAsBefore", { name: item.language });
        return t(({ added: "languageAdded", voice: "voiceChanged", removed: "removedLately", back: "backLately" } as const)[item.how], { name: item.language });
      case "gone": return t("disconnectedLately", { project: projectName(item.project) });
      case "fetched": return tn(item.first ? "fetchedLately" : "appChanged", item.texts);
      case "text": return <a href={textsUrl(item.project, item.locale, { text: item.key })}><Said kind={kindOf(item.value)} value={item.value} lang={item.locale} quote /></a>;
      case "run": {
        if (item.status === "error") return tn("ranFailed", item.failed);
        if (item.status === "cancelled") return item.written ? tn("ranStopped", item.written) : t("ranStoppedEarly");
        if (!item.written) return tn("ranCarried", item.carried);
        const came = !item.rewrites || item.changed === item.written ? "" : item.changed ? `, ${tn("ranDiffers", item.changed)}` : `, ${t("ranSame")}`;
        return `${tn(item.rewrites ? "ranRewrote" : "ranWrote", item.written)}${came}${item.failed ? `, ${tn("ranMissed", item.failed)}` : ""}${item.takenBack ? ` ${t("versionUndone")}` : ""}`;
      }
    }
  };
  const where = (item: Happening) => [
    "author" in item ? item.author : "", props.named && item.what !== "gone" ? projectName(item.project) : "",
    item.what === "text" || item.what === "run" ? item.language : "", when(item.at),
  ].filter(Boolean).join(", ");
  const question = () => { const item = asking(); return item?.what === "run" ? tn(item.rewrites ? "undoRunAsk" : "undoWrittenAsk", item.changed, { language: item.language, project: projectName(item.project) }) : ""; };
  return (
    <>
    <ol class="lately">
      <For each={props.items} fallback={<li class="hint">{t("latelyEmpty")}</li>}>{item => (
        <li>
          <p>{said(item)}</p>
          <p class="hint">
            {where(item)}
            <Show when={recent(item) && undoable(item)}> <button type="button" class="link" onClick={() => { if (item.what === "run") setAsking(item); else void takeBack(item); }}>{t("undo")}</button></Show>
            <Show when={item.what === "gone"}> <button type="button" class="link" onClick={() => void reconnect(item.project)}>{t("bringBack")}</button></Show>
          </p>
        </li>
      )}</For>
    </ol>
    <Dialog open={Boolean(asking())} title={question()} confirm={t("undoRun")} onConfirm={() => void takeBack(asking()!)} onClose={() => setAsking(undefined)}><p>{rewrote() ? t("undoRunText") : t("undoWrittenText")}</p></Dialog>
    </>
  );
}

function headline(count: number, running: number): string {
  if (count) return tn("headline", count);
  return running ? t("headlineRunning") : t("headlineNothing");
}

/** A preset that is being made: begun in settings or while adding a language, also from before there were presets. */
const isPreset = (item: UnsentVoice) => item.locale.startsWith("+") || (!item.locale && !item.preset);
function unfinishedUrl(item: UnsentVoice): string {
  const make = item.locale.slice(1) || "new";
  if (isPreset(item)) return item.project ? newLanguageUrl(item.project, { make }) : `/settings?make=${encodeURIComponent(make)}`;
  return item.preset ? newLanguageUrl(item.project, { use: item.preset }) : voiceUrl(item.project, item.locale);
}
const unfinishedName = (item: UnsentVoice) => (isPreset(item) ? (item.name ? t("presetNamed", { name: item.name }) : t("presetNew")) : item.preset ? t("newLanguageNamed", { name: item.name }) : t("voiceOf", { name: shownName(item.locale, item.name) }));

export function TodayPage() {
  const report = createMemo(() => { const data = workspace(); return data && reportOf(data); });
  const quiet = createMemo(() => {
    const data = workspace(), now = report();
    if (!data || !now) return [];
    const busy = new Set([...now.needsYou, ...now.setAside].flatMap(item => (item.kind === "ai" ? item.places.map(place => place.project.project) : "place" in item ? [item.place.project.project] : [item.project.project])));
    return data.projects.filter(project => !busy.has(project.project) && !project.languages.some(language => language.run || language.unseen));
  });
  const firstName = () => (auth()?.user?.name ?? auth()?.user?.username ?? "").split(" ")[0];
  return (
    <Show when={workspace()} fallback={<Show when={workspaceError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={workspaceError()} retry={() => void loadWorkspace()} /></div></Show>}>
      {data => (
        <Show when={data().projects.length} fallback={<ConnectPage first />}>
          <div class="page today">
            <div class="report">
              <h1 class="headline"><span>{firstName() ? t("hello", { name: firstName()! }) : t("helloAll")}.</span> {headline(report()!.needsYou.length, report()!.running.length)}.</h1>

              <Show when={unsentTexts().length + unsentVoices().length}>
                <section class="unfinished">
                  <h2>{t("unfinishedTitle")}</h2>
                  <ul>
                    <For each={unsentTexts().slice(0, 3)}>{item => (
                      <li><a href={textsUrl(item.project, item.locale, { text: item.key })}><Said kind="text" value={plain(kindOf(item.value), item.value)} lang={item.locale} quote /><span>{projectName(item.project)}, {languageOf(item.project, item.locale)?.name ?? item.locale}</span></a></li>
                    )}</For>
                    <For each={unsentVoices().slice(0, 3)}>{item => (
                      <li><a href={unfinishedUrl(item)}><b>{unfinishedName(item)}</b><span>{item.project ? projectName(item.project) : t("settings")}</span></a></li>
                    )}</For>
                  </ul>
                </section>
              </Show>

              <Show when={report()!.running.length}>
                <ul class="items"><For each={report()!.running} keyed={place => place.language.run!.id}>{place => <Running place={place()} named />}</For></ul>
              </Show>

              <Items items={report()!.needsYou} named />

              <Show when={report()!.unread.length}>
                <section class="calm">
                  <h2>{t("unreadTitle")}</h2>
                  <p class="hint">{report()!.needsYou.some(item => item.kind === "look") ? t("unreadSome") : t("unreadText")}</p>
                  <ul class="plain-rows">
                    <For each={gather(report()!.unread)}>{({ project, languages }: Group) => (
                      <li>
                        <p class="where"><AppName project={project.project} link /> {spoken(languages)}</p>
                        <p>{tn("unreadCount", languages.reduce((sum, language) => sum + language.unseen, 0))}, {t("lastWritten", { when: when(languages.map(language => language.lastWrittenAt).sort().at(-1)) })}</p>
                        <Show when={languages.length === 1} fallback={<a class="button" href={projectUrl(project.project)}>{t("seeLanguages")}</a>}><a class="button" href={textsUrl(project.project, languages[0]!.locale, { show: "unread" })}>{t("readThem")}</a></Show>
                      </li>
                    )}</For>
                  </ul>
                </section>
              </Show>

              <Show when={quiet().length}>
                <section class="calm">
                  <h2>{t("quietTitle")}</h2>
                  <ul class="plain-rows">
                    <For each={quiet()}>{project => (
                      <li>
                        <p class="where"><AppName project={project.project} link /></p>
                        <p>{tn("quietText", project.texts ?? 0, { languages: spoken(project.languages) })}</p>
                      </li>
                    )}</For>
                  </ul>
                </section>
              </Show>

              <Show when={report()!.setAside.length}>
                <details class="aside">
                  <summary>{tn("asideTitle", report()!.setAside.length)} <Icon name="down" size={12} /></summary>
                  <Items items={report()!.setAside} named aside />
                </details>
              </Show>
            </div>

            <aside class="side" aria-label={t("latelyTitle")}>
              <h2>{t("latelyTitle")}</h2>
              <Lately items={data().lately.slice(0, 8)} named />
            </aside>
          </div>
        </Show>
      )}
    </Show>
  );
}
