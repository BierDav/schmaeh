/** The frame around every page: where you can go, what you are looking for, and what just happened. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { Choice } from "./choice";
import { AppIcon, Mark } from "./app-parts";
import { AccountPage, chooseUiLocale } from "./account";
import mark from "./assets/mark.svg";
import type { AuthConfig } from "./connect-types";
import { auth, authError, forgetWorkspace, languageOf, loadWorkspace, onServerChange, projectOf, refreshWorkspace, setAuth, setAuthError, workspace, type LanguageState, type ProjectState } from "./data";
import { KeyOverview, showKeys } from "./keys";
import { initLocale, languages, locale, refreshUiLanguages, setLocale, t } from "./i18n";
import { project as uiProject } from "./i18n/catalog";
import { actionUrl, callAction, dismissToast, followChanges, pushToast, toasts, undoLast } from "./live";
import { AppsPage } from "./pages/apps";
import { ConnectPage } from "./pages/connect";
import { GeneralPage } from "./pages/general";
import { NewLanguagePage } from "./pages/new-language";
import { NoLanguage } from "./pages/place";
import { ProjectPage } from "./pages/project";
import { RoundPage } from "./pages/round";
import { SettingsPage } from "./pages/settings";
import { SourcePage } from "./pages/source";
import { TextsPage } from "./pages/texts";
import { answerFetches, TodayPage } from "./pages/today";
import { VoicePage } from "./pages/voice";
import { appList, languageList, openPalette, Palette, type List } from "./palette";
import { reportOf } from "./report";
import { go, lastPlace, newLanguageUrl, projectUrl, route, settingsUrl, startRouter, withQuery, type Route } from "./router";
import { Scrollbar } from "./scrollbar";
import { sayError } from "./text-actions";
import { Failed, Icon, Kbd, Menu, mod, Notice, projectName, Waiting } from "./ui";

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

type RailRow = { id: string; to: string; name: string; here?: boolean; project: ProjectState; languages: LanguageState[]; app?: boolean };
type Way = { to: string; name: string };
/** A section of the menu: what is in it, how to find or add something, and the list. A long list scrolls on its own, so that what is above it stays in sight. */
function RailList(props: { label: string; find: List; add?: Way; rows: RailRow[] }) {
  let list!: HTMLUListElement;
  createEffect(() => props.rows.find(row => row.here)?.id, here => {
    const row = here && list.querySelector<HTMLElement>("[aria-current]");
    if (row && (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = row.offsetTop - list.clientHeight / 2;
  });
  return (
    <>
      <div class="rail-label">
        <h3>{props.label}</h3>
        <Show when={props.rows.length}><button type="button" title={props.find.placeholder} aria-label={props.find.placeholder} onClick={() => openPalette(props.find)}><Icon name="search" size={15} /></button></Show>
        <Show when={props.add}>{add => <a href={add().to} title={add().name} aria-label={add().name} aria-current={route().path === add().to ? "page" : undefined}><Icon name="plus" /></a>}</Show>
      </div>
      <ul class="rail-list" aria-label={props.label} ref={el => { list = el; }}>
        <For each={props.rows} keyed={row => row.id}>{row => (
          <li><a class="rail-link" href={row().to} aria-current={row().here ? "page" : undefined}><Show when={row().app}><AppIcon project={row().id} /></Show><span>{row().name}</span><Mark project={row().project} languages={row().languages} app={row().app} /></a></li>
        )}</For>
      </ul>
    </>
  );
}

/**
 * The menu says where the page is: outside, or in one app. Twenty apps with forty languages each fit into no single list. Both levels
 * are built alike, pages first and then one section with a list. The first line says which app this is, and the logo in it leads out.
 * Both levels stay in the page, so that the list of apps is still where somebody left it.
 */
function Rail(props: { onGo: () => void }) {
  let rail!: HTMLElement;
  const here = () => route().parts;
  /** The app the page is in, if there is such an app. */
  const app = () => (here()[0] === "p" && (!workspace() || projectOf(here()[1] ?? "")) ? here()[1] : undefined);
  /** The level that was left takes the focus with it; it goes on where somebody is now. */
  const refocus = () => requestAnimationFrame(() => {
    const held = document.activeElement, link = ".rail-level:not([hidden]) .rail-link";
    if (!held || held === document.body || held.closest("[hidden]")) (rail.querySelector<HTMLElement>(`${link}[aria-current]`) ?? rail.querySelector<HTMLElement>(link))?.focus({ preventScroll: true });
  });
  const failing = () => { const data = workspace(); return Boolean(data && reportOf(data).needsYou.some(item => item.kind === "ai" || item.kind === "git")); };
  const needs = () => { const data = workspace(); return data ? reportOf(data).needsYou.length : 0; };
  const at = (yes: boolean) => (yes ? "page" : undefined);
  return (
    <nav class="rail" aria-label={t("navigation")} ref={el => { rail = el; }} onClick={event => { if ((event.target as Element).closest("a")) { props.onGo(); refocus(); } }}>
      <Show when={app()} keyed fallback={<a class="brand" href="/"><img src={mark} alt="" width="30" height="30" /><span>Schmäh</span></a>}>
        {id => (
          <div class="rail-app">
            <a class="brand" href="/" title={t("toToday")} aria-label={t("toToday")}><img src={mark} alt="" width="30" height="30" /></a>
            <h2><button type="button" title={t("switchApp")} aria-label={`${projectName(id)}. ${t("switchApp")}`} onClick={() => openPalette(appList())}><AppIcon project={id} /><span>{projectName(id)}</span><Icon name="switch" size={14} /></button></h2>
          </div>
        )}
      </Show>
      <button type="button" class="rail-find" onClick={() => { props.onGo(); openPalette(); }}><Icon name="search" /><span>{t("search")}</span><Kbd keys={`${mod}K`} /></button>
      <div class="rail-level" hidden={Boolean(app())}>
        <a class="rail-link" href="/" aria-current={at(route().path === "/")}><span>{t("today")}</span><Show when={needs()}><span class={["badge", { failed: failing() }]}>{needs()}</span></Show></a>
        <a class="rail-link" href="/apps" aria-current={at(route().path === "/apps")}><span>{t("allApps")}</span></a>
        <a class="rail-link" href="/settings" aria-current={at(route().path === "/settings")}><span>{t("settings")}</span></a>
        <RailList label={t("apps")} find={appList()} add={{ to: "/connect", name: t("connectShort") }} rows={(workspace()?.projects ?? []).map(project => ({ id: project.project, to: projectUrl(project.project), name: projectName(project.project), project, languages: project.languages, app: true }))} />
      </div>
      <div class="rail-level" hidden={!app()}>
        <Show when={app()} keyed>
          {id => (
            <>
              <a class="rail-link" href={projectUrl(id)} aria-current={at(here().length === 2 || here()[2] === "source")}><span>{t("overview")}</span><Show when={projectOf(id)?.problem}><span class="badge failed" role="img" aria-label={t("gitTrouble")}>!</span></Show></a>
              <a class="rail-link" href={settingsUrl(id)} aria-current={at(here()[2] === "settings")}><span>{t("settings")}</span></a>
              <RailList label={t("languages")} find={languageList(id)} add={projectOf(id)?.texts === null ? undefined : { to: newLanguageUrl(id), name: t("addLanguage") }} rows={(projectOf(id)?.languages ?? []).map(language => ({ id: language.locale, to: lastPlace(id, language.locale), name: language.name, here: here()[2] === language.locale, project: projectOf(id)!, languages: [language] }))} />
            </>
          )}
        </Show>
      </div>
      <Profile />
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
    <Menu label={t("profileMenu", { name: name() })} class="profile" button={<>
      <Show when={user()?.picture} fallback={<span class="avatar">{name().slice(0, 1).toUpperCase()}</span>}>{src => <img class="avatar" src={src()} alt="" width="28" height="28" />}</Show>
      <span>{name()}</span>
    </>}>
      <label>{t("language")}
        <Choice label={t("language")} value={locale()} options={Object.entries(languages())} onChoose={tag => chooseUiLocale(tag, true)} />
      </label>
      <a href="/account">{t("account")}</a>
      <button type="button" class="only-keys" onClick={showKeys}>{t("keysTitle")}<Kbd keys="?" /></button>
      <button type="button" onClick={() => void leave()}>{t("signOut")}</button>
    </Menu>
  );
}

/**
 * The way back from a page, which is one level up, wherever somebody came from. The phone has more of them, and says
 * more: an open text covers its list there, and the menu, which has the name of the app and the way out of it, is closed.
 */
function upFrom({ parts: [first, project, second], query }: Route): { up?: Way; phone?: Way } {
  if (first === "account" || first === "settings") return { up: { to: "/", name: t("today") } };
  const apps = { to: "/apps", name: t("allApps") };
  if (first === "connect") return { up: apps };
  if (first !== "p" || !project) return {};
  if (!second) return { phone: apps };
  const overview = projectUrl(project);
  // Two steps, and on a phone three: the list of presets, one of them, and trying it.
  const chosen = second === "new-language" && query.get("use"), looking = second === "new-language" && query.get("look");
  if (chosen) return { up: { to: newLanguageUrl(project, { look: chosen }), name: t("stepChoose") } };
  if (looking) return { up: { to: overview, name: t("overview") }, phone: { to: withQuery({ look: undefined }), name: t("presetsTitle") } };
  return { up: { to: overview, name: t("overview") }, phone: query.get("text") ? { to: withQuery({ text: undefined }), name: t("backToList") } : { to: overview, name: projectName(project) } };
}

const BackTo = (props: { way: Way }) => <a class="button plain back-to" href={props.way.to} aria-label={t("backToProject", { project: props.way.name })}><Icon name="up" /><span>{props.way.name}</span></a>;

function Page() {
  // One string per page, so that a page is only built anew when it is another page.
  const page = () => {
    const [first, project, second, third] = route().parts;
    if (!first) return "today";
    if (first === "connect" || first === "account" || first === "settings" || (first === "apps" && !project)) return first;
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
        if (kind === "apps") return <AppsPage />;
        if (kind === "connect") return <ConnectPage />;
        if (kind === "account") return <AccountPage />;
        if (kind === "settings" && !project) return <GeneralPage />;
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
  const names = first === "apps" ? [t("allApps")] : first === "connect" ? [t("connectTitle")] : first === "account" ? [t("account")] : first === "settings" ? [t("settings")] : first === "p" && project
    ? [locale === "settings" ? t("settings") : locale === "new-language" ? t("newLanguageTitle") : locale === "source" ? t("sourceTexts") : view === "voice" ? `${t("voice")}, ${language ?? locale}` : language ?? locale ?? "", projectName(project)] : [];
  return [...names.filter(Boolean), "Schmäh"].join(" – ");
};

export function App() {
  const [menuOpen, setMenuOpen] = createSignal(false, writes);
  let notices!: HTMLDivElement;
  // Keep the sticky review buttons above a confirmation, including when its text wraps.
  onSettled(() => {
    const observer = new ResizeObserver(() => {
      const box = notices.getBoundingClientRect();
      document.documentElement.style.setProperty("--toast-space", box.height ? `${innerHeight - box.top}px` : "0px");
    });
    observer.observe(notices);
    return () => observer.disconnect();
  });
  onSettled(() => {
    const stop = startRouter();
    void initLocale().then(loadAuth);
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      // While something typed is not saved, the browser's own undo is the one that is meant.
      const field = (event.target as Element | null)?.closest?.("input, textarea, .choice, dialog");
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
  createEffect(() => route().path, () => { setMenuOpen(false); });
  const focus = () => route().parts[3] === "round";
  const shell = () => auth()?.user;
  const ways = () => upFrom(route());

  return (
    <>
      <Show when={auth()} fallback={<Show when={authError()} fallback={<div class="page"><Waiting /></div>}><div class="page"><Failed what={authError()} retry={() => void loadAuth()} /></div></Show>}>
        <Show when={shell()} fallback={<SignIn />}>
          <div class="shell" data-focus={focus() ? "" : undefined} data-menu={menuOpen() ? "" : undefined} onKeyDown={event => { if (event.key === "Escape" && menuOpen()) setMenuOpen(false); }}>
            <Show when={!focus()}>
              <Rail onGo={() => setMenuOpen(false)} />
              <button type="button" class="veil" tabindex="-1" aria-hidden="true" onClick={() => setMenuOpen(false)} />
              <header class="top">
                <button type="button" class="plain" aria-label={t("navigation")} aria-expanded={menuOpen() ? "true" : "false"} onClick={() => setMenuOpen(open => !open)}><Icon name="menu" size={20} /></button>
                <Show when={ways().phone ?? ways().up} fallback={<a class="brand" href="/"><img src={mark} alt="" width="26" height="26" /><span>Schmäh</span></a>}>{way => <BackTo way={way()} />}</Show>
                <button type="button" class="plain find-open" aria-label={t("search")} onClick={() => openPalette()}><Icon name="search" size={20} /></button>
              </header>
            </Show>
            <main class="main">
              {/* In a line of its own and quiet: people should read the title first. */}
              <Show when={!focus() && ways().up}>{way => <div class="way-back"><BackTo way={way()} /></div>}</Show>
              <Page />
            </main>
            <Palette />
            <KeyOverview />
          </div>
        </Show>
      </Show>
      <Scrollbar />
      <div class="toasts" ref={el => { notices = el; }} role="status" aria-live="polite">
        <For each={toasts()} keyed={toast => toast.id}>{toast => (
          <div class="toast" data-kind={toast().kind} inert={toast().leaving} aria-hidden={toast().leaving ? "true" : undefined}>
            <Show when={toast().kind === "success"}><Icon name="check" size={18} /></Show>
            <span>{toast().text}</span>
            <Show when={toast().undo}>{undo => <button type="button" onClick={() => { if (undo().during || !undoLast()) { dismissToast(toast().id); undo().run(); } }}>{undo().label}</button>}</Show>
            <button type="button" class="toast-close" aria-label={t("close")} onClick={() => dismissToast(toast().id)}><Icon name="close" size={14} /></button>
          </div>
        )}</For>
      </div>
    </>
  );
}
