/** The frame around every page: where you can go, what you are looking for, and what just happened. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { loosely } from "../shared/texts";
import { AccountPage, chooseUiLocale } from "./account";
import mark from "./assets/mark.svg";
import type { AuthConfig } from "./connect-types";
import { auth, authError, forgetWorkspace, languageOf, loadWorkspace, onServerChange, projectOf, refreshWorkspace, setAuth, setAuthError, workspace, type LanguageState, type ProjectState } from "./data";
import { Find } from "./find";
import { KeyOverview, showKeys } from "./keys";
import { initLocale, languages, locale, refreshUiLanguages, setLocale, t } from "./i18n";
import { project as uiProject } from "./i18n/catalog";
import { actionUrl, callAction, dismissToast, followChanges, pushToast, toasts, undoLast } from "./live";
import { ConnectPage } from "./pages/connect";
import { NoLanguage } from "./pages/place";
import { ProjectPage } from "./pages/project";
import { RoundPage } from "./pages/round";
import { SettingsPage } from "./pages/settings";
import { SourcePage } from "./pages/source";
import { TextsPage } from "./pages/texts";
import { answerFetches, TodayPage } from "./pages/today";
import { NewLanguagePage, VoicePage } from "./pages/voice";
import { reportOf, toLook, waiting } from "./report";
import { go, lastPlace, newLanguageUrl, projectUrl, route, settingsUrl, startRouter } from "./router";
import { sayError } from "./text-actions";
import { Failed, Icon, Kbd, Menu, Notice, projectName, Sign, tn, Waiting } from "./ui";

const writes = { ownedWrite: true };
const WANTED = "schmaeh.wantedPage";

async function loadAuth() {
  try {
    const next = await callAction("auth.status") as AuthConfig;
    setAuth(next);
    setAuthError("");
    if (next.uiLocale && next.uiLocale !== locale()) void setLocale(next.uiLocale);
    if (!next.user) return;
    void loadWorkspace();
    // Signing in leads back to "/", so continue where the link was going.
    let wanted: string | null = null;
    try { wanted = sessionStorage.getItem(WANTED); sessionStorage.removeItem(WANTED); } catch {}
    if (wanted && route().path === "/") go(wanted, { replace: true });
  } catch (cause) { setAuthError(cause instanceof Error ? cause.message : t("unexpectedError")); }
}

function SignIn() {
  const refused = route().query.get("authError");
  onSettled(() => { if (route().path !== "/") try { sessionStorage.setItem(WANTED, location.pathname + location.search); } catch {} });
  const provider = () => auth()?.providerName ?? "Quickme";
  return (
    <main class="signin">
      <img src={mark} alt="" width="72" height="72" />
      <h1>Schmäh</h1>
      <p class="lead">{t("signInLead")}</p>
      <ul class="signin-lines" aria-hidden="true">
        <li>Your basket is empty</li><li lang="de-AT">Dein Korb ist leer</li><li lang="de-AT">In dein Körberl is no nix drin</li>
      </ul>
      <Show when={refused}><p class="trouble" role="alert">{t("signInRefused")}</p></Show>
      <Show when={auth()?.enabled} fallback={<p class="trouble">{t("signInMissing")}</p>}>
        <a class="button primary" href={actionUrl("auth.login")}>{t("signInWith", { provider: provider() })}</a>
        <p class="hint">{t("signInHint", { provider: provider() })}</p>
      </Show>
    </main>
  );
}

/** How an app or one of its languages is doing, in a single mark: what failed counts more than what is worth a look. */
function Mark(props: { project: ProjectState; languages: LanguageState[]; app?: boolean }) {
  const sum = (count: (language: LanguageState) => number) => props.languages.reduce((all, language) => all + count(language), 0);
  const look = () => sum(language => waiting(workspace()!, props.project.project, language));
  const put = () => sum(language => (language.run ? 0 : toLook(language)));
  const missing = () => sum(language => language.missing);
  return (
    <>{
      props.app && props.project.problem ? <span class="badge failed" role="img" aria-label={t("gitTrouble")}>!</span>
        : props.languages.some(language => language.problem && !language.run) ? <span class="badge failed" role="img" aria-label={t("markTrouble")}>!</span>
        : look() ? <span class="badge" title={tn("statusLook", look())}>{look().toLocaleString()}</span>
        : props.languages.some(language => language.run) ? <span class="busy" role="img" aria-label={t("aiWriting")} />
        : put() ? <span class="badge quiet" title={tn("statusLook", put())}>{put().toLocaleString()}</span>
        : missing() ? <span class="lacking" title={tn("statusMissing", missing())} aria-label={tn("statusMissing", missing())} role="img">{missing().toLocaleString()}</span> : null
    }</>
  );
}

type RailRow = { id: string; to: string; name: string; here: boolean; project: ProjectState; languages: LanguageState[]; app?: boolean };
/** A list that can be long scrolls on its own, so that the way back and the field to search it stay in sight. */
function RailList(props: { label: string; find: string; rows: RailRow[] }) {
  const [query, setQuery] = createSignal("", writes);
  const shown = createMemo(() => { const seen = new RegExp(loosely(query().trim())); return props.rows.filter(row => seen.test(row.name.toLowerCase())); });
  let list!: HTMLUListElement;
  createEffect(() => props.rows.find(row => row.here)?.id, here => {
    const row = here && list.querySelector<HTMLElement>("[aria-current]");
    if (row && (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = row.offsetTop - list.clientHeight / 2;
  });
  return (
    <>
      <Show when={props.rows.length > 10}>
        <label class="find">
          <Icon name="search" size={14} />
          <input
            type="search" value={query()} placeholder={props.find} aria-label={props.find} autocomplete="off" onInput={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === "Enter") list.querySelector<HTMLElement>("a")?.click();
              else if (event.key === "Escape" && query()) { event.stopPropagation(); setQuery(""); }
            }}
          />
        </label>
      </Show>
      <ul class="rail-list" aria-label={props.label} ref={el => { list = el; }} onClick={event => { if ((event.target as Element).closest("a")) setQuery(""); }}>
        <For each={shown()} keyed={row => row.id} fallback={<Show when={query()}><li class="hint">{t("nothingFound", { query: query() })}</li></Show>}>{row => (
          <li><a class="rail-link" href={row().to} aria-current={row().here ? "page" : undefined}><span>{row().name}</span><Mark project={row().project} languages={row().languages} app={row().app} /></a></li>
        )}</For>
      </ul>
    </>
  );
}

/** The menu shows one level at a time, all apps or one app with its languages: twenty apps with forty languages each fit into no list. */
function Rail(props: { onGo: () => void }) {
  let rail!: HTMLElement;
  const here = () => route().parts;
  /** Somebody looks at the other apps without leaving the page they are on. */
  const [browsing, setBrowsing] = createSignal(false, writes);
  const current = createMemo(() => (here()[0] === "p" ? projectOf(here()[1] ?? "") : undefined));
  const inside = () => (browsing() ? undefined : current());
  createEffect(() => route().path, () => { setBrowsing(false); });
  /** The list that was left takes the focus with it; it goes on where somebody is now. */
  const refocus = () => requestAnimationFrame(() => { if (document.activeElement === document.body) (rail.querySelector<HTMLElement>("[aria-current]") ?? rail.querySelector<HTMLElement>(".rail-list a"))?.focus({ preventScroll: true }); });
  const failing = () => { const data = workspace(); return Boolean(data && reportOf(data).needsYou.some(item => item.kind === "ai" || item.kind === "git")); };
  const needs = () => { const data = workspace(); return data ? reportOf(data).needsYou.length : 0; };
  const at = (yes: boolean) => (yes ? "page" : undefined);
  return (
    <nav class="rail" aria-label={t("navigation")} ref={el => { rail = el; }} onClick={event => { if ((event.target as Element).closest("a")) { setBrowsing(false); props.onGo(); refocus(); } }}>
      <a class="brand" href="/"><img src={mark} alt="" width="30" height="30" /><span>Schmäh</span></a>
      <a class="rail-link" href="/" aria-current={at(route().path === "/")}>{t("today")}<Show when={needs()}><span class={["badge", { failed: failing() }]}>{needs()}</span></Show></a>
      <Show when={inside()?.project} keyed fallback={
        <div class="rail-level">
          <h2>{t("apps")}</h2>
          <RailList label={t("apps")} find={t("findApp")} rows={(workspace()?.projects ?? []).map(project => ({ id: project.project, to: projectUrl(project.project), name: projectName(project.project), here: current()?.project === project.project, project, languages: project.languages, app: true }))} />
          <a class="rail-link connect-link" href="/connect" aria-current={at(route().path === "/connect")}><Icon name="plus" size={14} />{t("connectShort")}</a>
        </div>
      }>
        {id => (
          <div class="rail-level">
            <button type="button" class="rail-back" onClick={() => { setBrowsing(true); refocus(); }}><Icon name="up" />{t("allApps")}</button>
            <a class="rail-link rail-app" href={projectUrl(id)} aria-current={at(here().length === 2 || here()[2] === "source")}><Sign project={id} /><Show when={inside()?.problem}><span class="badge failed" role="img" aria-label={t("gitTrouble")}>!</span></Show></a>
            <RailList label={t("languages")} find={t("findLanguage")} rows={(inside()?.languages ?? []).map(language => ({ id: language.locale, to: lastPlace(id, language.locale), name: language.name, here: here()[2] === language.locale, project: inside()!, languages: [language] }))} />
            <div>
              <Show when={inside()?.texts !== null}><a class="rail-link connect-link" href={newLanguageUrl(id)} aria-current={at(here()[2] === "new-language")}><Icon name="plus" size={14} />{t("addLanguage")}</a></Show>
              <a class="rail-link connect-link" href={settingsUrl(id)} aria-current={at(here()[2] === "settings")}><Icon name="settings" size={14} />{t("settings")}</a>
            </div>
          </div>
        )}
      </Show>
    </nav>
  );
}

function Profile() {
  const user = () => auth()?.user;
  const name = () => user()?.name || user()?.username || user()?.email || "";
  const leave = async () => {
    try { await callAction("auth.logout"); } catch (cause) { sayError(cause); return; }
    forgetWorkspace();
    setAuth(current => current && { ...current, user: null });
    go("/");
  };
  return (
    <Menu label={t("profileMenu", { name: name() })} class="to-right profile" button={
      <Show when={user()?.picture} fallback={<span class="avatar">{name().slice(0, 1).toUpperCase()}</span>}>{src => <img class="avatar" src={src()} alt="" width="32" height="32" />}</Show>
    }>
      <p class="menu-title">{name()}</p>
      <label>{t("language")}
        <select value={locale()} onChange={event => chooseUiLocale(event.currentTarget.value, true)}>
          <For each={Object.entries(languages())}>{([tag, label]) => <option value={tag} selected={tag === locale()}>{label}</option>}</For>
        </select>
      </label>
      <a href="/account">{t("account")}</a>
      <button type="button" class="only-keys" onClick={showKeys}>{t("keysTitle")}<Kbd keys="?" /></button>
      <button type="button" onClick={() => void leave()}>{t("signOut")}</button>
    </Menu>
  );
}

function Page() {
  // One string per page, so that a page is only built anew when it is another page.
  const page = () => {
    const [first, project, second, third] = route().parts;
    if (!first) return "today";
    if (first === "connect" || first === "account") return first;
    if (first !== "p" || !project) return "none";
    if (!second) return `project ${project}`;
    if (second === "settings" || second === "new-language" || second === "source") return `${second} ${project}`;
    if (!third) return `texts ${project} ${second}`;
    return third === "voice" ? `voice ${project} ${second}` : third === "round" ? `round ${project} ${second} ${route().query.get("of") ?? "look"}` : "none";
  };
  const known = (project: string) => !workspace() || workspace()!.projects.some(item => item.project === project);
  return (
    <Show when={page()} keyed>
      {name => {
        const [kind, project = "", language = ""] = name.split(" ");
        if (kind === "today") return <TodayPage />;
        if (kind === "connect") return <ConnectPage />;
        if (kind === "account") return <AccountPage />;
        if (kind === "none") return <div class="page"><Notice title={t("noPage")} action={<a class="button primary" href="/">{t("toToday")}</a>}>{t("noPageText")}</Notice></div>;
        if (kind === "project") return <ProjectPage project={project} />;
        return (
          <Show when={known(project)} fallback={<ProjectPage project={project} />}>
            {kind === "settings" ? <SettingsPage project={project} />
              : kind === "new-language" ? <NewLanguagePage project={project} />
              : kind === "source" ? <SourcePage project={project} />
              : (
                <Show when={!workspace() || languageOf(project, language)} fallback={<NoLanguage project={project} locale={language} />}>
                  {kind === "texts" ? <TextsPage project={project} locale={language} />
                    : kind === "voice" ? <VoicePage project={project} locale={language} />
                    : <RoundPage project={project} locale={language} />}
                </Show>
              )}
          </Show>
        );
      }}
    </Show>
  );
}

const pageTitle = () => {
  const [first, project, locale, view] = route().parts;
  const language = workspace()?.projects.find(item => item.project === project)?.languages.find(item => item.locale === locale)?.name;
  const names = first === "connect" ? [t("connectTitle")] : first === "account" ? [t("account")] : first === "p" && project
    ? [locale === "settings" ? t("settings") : locale === "new-language" ? t("newLanguageTitle") : locale === "source" ? t("sourceTexts") : view === "voice" ? `${t("voice")}, ${language ?? locale}` : language ?? locale ?? "", projectName(project)] : [];
  return [...names.filter(Boolean), "Schmäh"].join(" – ");
};

export function App() {
  const [menuOpen, setMenuOpen] = createSignal(false, writes);
  const [finding, setFinding] = createSignal(false, writes);
  onSettled(() => {
    const stop = startRouter();
    void initLocale().then(loadAuth);
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      // While something typed is not saved, the browser's own undo is the one that is meant.
      const field = (event.target as Element | null)?.closest?.("input, textarea, select, dialog");
      if (field && (!field.closest(".desk") || document.querySelector(".live-note[data-state=unsaved]"))) return;
      event.preventDefault();
      if (!undoLast()) pushToast(t("nothingToUndo"));
    };
    document.addEventListener("keydown", onKey);
    return () => { stop(); document.removeEventListener("keydown", onKey); };
  });
  createEffect(() => Boolean(auth()?.user), signedIn => {
    if (!signedIn) return;
    return followChanges(event => {
      onServerChange(event);
      if (event.project === uiProject && event.type !== "job") { void refreshUiLanguages(); void setLocale(locale()); }
    }, () => { refreshWorkspace(); });
  });
  // "AI is writing" must not outlast the writing.
  let ran: number | undefined;
  createEffect(() => { const toast = toasts()[0]; return toast?.undo?.during ? { id: toast.id, runs: toast.undo.during() } : undefined; }, now => {
    if (now?.runs) ran = now.id; else if (now && now.id === ran) dismissToast(now.id);
  });
  answerFetches();
  // Names of languages are shown in the language of the interface.
  createEffect(locale, () => { if (workspace()) refreshWorkspace(); });
  createEffect(pageTitle, title => { document.title = title; });
  createEffect(() => route().path, () => { setMenuOpen(false); setFinding(false); });
  const focus = () => route().parts[3] === "round";
  const shell = () => auth()?.user;

  return (
    <>
      <Show when={auth()} fallback={<Show when={authError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={authError()} retry={() => void loadAuth()} /></div></Show>}>
        <Show when={shell()} fallback={<SignIn />}>
          <div class="shell" data-focus={focus() ? "" : undefined} data-menu={menuOpen() ? "" : undefined} onKeyDown={event => { if (event.key === "Escape" && menuOpen()) setMenuOpen(false); }}>
            <Show when={!focus()}>
              <Rail onGo={() => setMenuOpen(false)} />
              <button type="button" class="veil" tabindex="-1" aria-hidden="true" onClick={() => setMenuOpen(false)} />
              <header class="top" data-finding={finding() ? "" : undefined}>
                <button type="button" class="plain only-phone" aria-label={t("navigation")} aria-expanded={menuOpen() ? "true" : "false"} onClick={() => setMenuOpen(open => !open)}><Icon name="menu" size={20} /></button>
                <a class="brand only-phone" href="/"><img src={mark} alt="" width="26" height="26" /><span>Schmäh</span></a>
                <Find onLeave={() => setFinding(false)} />
                <button type="button" class="plain only-phone find-close" aria-label={t("close")} onClick={() => setFinding(false)}><Icon name="close" size={18} /></button>
                <button type="button" class="plain only-phone find-open" aria-label={t("findPlaceholder")} onClick={() => { setFinding(true); requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".finder input")?.focus()); }}><Icon name="search" size={20} /></button>
                <Profile />
              </header>
            </Show>
            <main class="main"><Page /></main>
            <KeyOverview />
          </div>
        </Show>
      </Show>
      <div class="toasts" role="status" aria-live="polite">
        <For each={toasts()}>{toast => (
          <div class="toast" data-kind={toast.kind}>
            <span>{toast.text}</span>
            <Show when={toast.undo}>{undo => <button type="button" onClick={() => { if (undo().during || !undoLast()) { dismissToast(toast.id); undo().run(); } }}>{undo().label}</button>}</Show>
            <button type="button" class="toast-close" aria-label={t("close")} onClick={() => dismissToast(toast.id)}><Icon name="close" size={12} /></button>
          </div>
        )}</For>
      </div>
    </>
  );
}
