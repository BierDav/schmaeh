/** From a repository to an app that speaks another language, in one go. */
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { GitProvider, GitRepo } from "../connect-types";
import { AppName } from "../app-parts";
import { auth, languageOf, loadWorkspace, projectOf, refreshWorkspace, workspace } from "../data";
import { t } from "../i18n";
import { nameOf, parentOf } from "../languages";
import { loadPresets } from "../presets";
import { callAction, pushToast, RequestError } from "../live";
import { problemText } from "../problems";
import { go, projectUrl } from "../router";
import { Choice } from "../choice";
import { Icon, projectName, tn, Waiting } from "../ui";
import { reconnect } from "./today";

const writes = { ownedWrite: true };
type Source = { provider: GitProvider; host: string; username?: string; token?: string };
type Found = GitRepo & { source: Source };
const serviceName = (provider: GitProvider) => (provider === "github" ? "GitHub" : "Gitea");
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "app";
const why = (cause: unknown, repo?: string) => {
  if (cause instanceof RequestError && cause.problem && cause.problem !== "unknown") { const text = problemText(cause.problem, { repo }); return `${text.what} ${text.todo}`; }
  return cause instanceof Error ? cause.message : t("unexpectedError");
};

export function ConnectPage(props: { first?: boolean }) {
  const linked = (): Source[] => Object.values(auth()?.user?.linkedAccounts ?? {}).filter(Boolean).map(account => ({ provider: account!.provider, host: account!.host, username: account!.username }));
  const [repos, setRepos] = createSignal<Found[] | undefined>(undefined, writes);
  const [failures, setFailures] = createSignal<string[]>([], writes);
  const [filter, setFilter] = createSignal("", writes);
  const [chosen, setChosen] = createSignal<Found | undefined>(undefined, writes);
  const [wanted, setWanted] = createSignal<string[]>(["de-AT"], writes);
  const [name, setName] = createSignal("", writes);
  const [branch, setBranch] = createSignal("", writes);
  const [file, setFile] = createSignal("", writes);
  const [channel, setChannel] = createSignal("stable", writes);
  const [doing, setDoing] = createSignal("", writes);
  const [failed, setFailed] = createSignal("", writes);
  const [needsFile, setNeedsFile] = createSignal(false, writes);
  // Another account or server.
  const [provider, setProvider] = createSignal<GitProvider>("github", writes);
  const [host, setHost] = createSignal("https://github.com", writes);
  const [owner, setOwner] = createSignal("", writes);
  const [repoName, setRepoName] = createSignal("", writes);
  const [token, setToken] = createSignal("", writes);

  async function load(sources: Source[], append = false) {
    setFailures([]);
    if (!append) setRepos(undefined);
    const lists = await Promise.all(sources.map(async (source): Promise<Found[]> => {
      try {
        const answer: { repos?: GitRepo[] } = await callAction("repos.list", { provider: source.provider, host: source.host, owner: source.username, gitToken: source.token });
        return (answer.repos ?? []).map(repo => ({ ...repo, source }));
      } catch (cause) {
        setFailures(all => [...all, `${serviceName(source.provider)}: ${why(cause)}`]);
        return [];
      }
    }));
    setRepos(before => [...lists.flat(), ...(append ? before ?? [] : [])].filter((repo, i, all) => all.findIndex(other => other.htmlUrl === repo.htmlUrl) === i));
  }
  onSettled(() => { void load(linked()); });

  const connected = (repo: Found) => workspace()?.projects.find(item => item.provider === repo.source.provider && item.owner.toLowerCase() === repo.owner.toLowerCase() && item.repo.toLowerCase() === repo.name.toLowerCase());
  /** Connected once and disconnected since: everything is still there. */
  const before = (repo: Found) => (connected(repo) ? undefined : workspace()?.disconnected.find(item => item.provider === repo.source.provider && item.owner.toLowerCase() === repo.owner.toLowerCase() && item.repo.toLowerCase() === repo.name.toLowerCase()));
  const shown = createMemo(() => {
    const words = filter().trim().toLowerCase();
    // What can still be connected comes first.
    return (repos() ?? []).filter(repo => !words || `${repo.fullName} ${repo.description}`.toLowerCase().includes(words))
      .sort((a, b) => Number(Boolean(connected(a))) - Number(Boolean(connected(b))));
  });
  /** The name of a disconnected app is taken too: its texts are still there. */
  const taken = (name: string) => Boolean(projectOf(name) || workspace()?.disconnected.some(item => item.project === name));
  const free = (wish: string) => {
    if (!taken(wish)) return wish;
    for (let i = 2; ; i++) if (!taken(`${wish}-${i}`)) return `${wish}-${i}`;
  };
  function choose(repo: Found | undefined) {
    setChosen(repo);
    setFailed("");
    setNeedsFile(false);
    setFile("");
    if (!repo) return;
    setName(free(slugOf(repo.name)));
    setBranch(repo.defaultBranch || "main");
    requestAnimationFrame(() => document.querySelector(".connect-form")?.scrollIntoView({ block: "nearest" }));
  }

  /** The first languages of most apps. All others are a step away once the app is there. */
  const offers = ["de-AT", "de-AT-x-wien", "de-AT-x-mundart", "de", "fr", "it", "es"];
  const toggle = (locale: string) => setWanted(all => (all.includes(locale) ? all.filter(item => item !== locale) : [...all, locale]));

  async function connect() {
    const repo = chosen();
    if (!repo || doing()) return;
    const project = slugOf(name());
    if (taken(project)) { setFailed(t("nameTaken", { name: projectName(project) })); return; }
    setFailed("");
    setDoing(t("doingFetch"));
    try {
      const presets = wanted().length ? await loadPresets() : [];
      const picked = offers.filter(locale => wanted().includes(locale)).flatMap(locale => presets.find(preset => !preset.own && preset.locale === locale) ?? []);
      await callAction("projects.connect", {
        project, provider: repo.source.provider, host: repo.source.host, owner: repo.owner, repo: repo.name, branch: branch().trim() || "main",
        catalogPath: file().trim(), defaultChannel: channel().trim() || "stable", defaultLocale: wanted()[0] ?? "de-AT", linkedUsername: repo.source.username,
      });
      let entries: number;
      try {
        ({ entries } = await callAction("projects.sync", { project, gitToken: repo.source.token }));
      } catch (cause) {
        // Without texts there is nothing to come back to, so leave nothing behind.
        await callAction("projects.disconnect", { project }).catch(() => {});
        refreshWorkspace();
        const problem = cause instanceof RequestError ? cause.problem : undefined;
        setNeedsFile(problem === "git_file");
        if (problem === "git_file") requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".connect-form input")?.focus());
        setFailed(problem === "git_file" ? "" : why(cause, repo.fullName));
        return;
      }
      setDoing(t("doingLanguages"));
      await loadWorkspace();
      // An app that was connected before still has its languages, and the voice somebody gave them.
      for (const { locale, name, instructions, glossary } of picked) {
        if (languageOf(project, locale)) await callAction("languages.translate", { project, locale });
        else await callAction("languages.set", { project, locale, name, instructions, glossary, parentLocale: parentOf(locale, wanted()) });
      }
      await loadWorkspace();
      setTimeout(refreshWorkspace, 400);
      // Languages the app had before may need nothing.
      const writes = picked.reduce((sum, { locale }) => sum + (languageOf(project, locale)?.missing ?? 0), 0);
      pushToast(writes ? tn("connectedTranslating", writes, { project: projectName(project) }) : tn("connected", entries, { project: projectName(project) }), "success");
      go(projectUrl(project));
    } catch (cause) { setFailed(why(cause, repo.fullName)); } finally { setDoing(""); }
  }

  const other = () => (
    <div class="other-source">
      <div class="pair">
        <span class="choice-field">{t("service")}
          <Choice label={t("service")} value={provider()} options={[["github", "GitHub"], ["gitea", "Gitea"]]} onChoose={value => {
            const next = value as GitProvider;
            setProvider(next);
            setHost(next === "github" ? "https://github.com" : auth()?.giteaUrl ?? "");
          }} />
        </span>
        <label>{t("server")}<input type="url" value={host()} onInput={event => setHost(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
      </div>
      <div class="pair">
        <label>{t("repoOwner")}<input value={owner()} onInput={event => setOwner(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
        <label>{t("repoNameOptional")}<input value={repoName()} onInput={event => setRepoName(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
      </div>
      <label>{t("accessToken")}<input type="password" value={token()} onInput={event => setToken(event.currentTarget.value)} autocomplete="off" /></label>
      <p class="hint">{t("accessTokenHint")}</p>
      <button type="button" disabled={!host().trim() || (!owner().trim() && !token().trim())} onClick={() => {
        const source: Source = { provider: provider(), host: host().trim(), username: owner().trim() || undefined, token: token().trim() || undefined };
        const repo = repoName().trim();
        if (repo && owner().trim()) {
          const found: Found = { fullName: `${owner().trim()}/${repo}`, owner: owner().trim(), name: repo, defaultBranch: "main", isPrivate: Boolean(token().trim()), htmlUrl: `${host().trim()}/${owner().trim()}/${repo}`, description: "", source };
          setRepos(all => [found, ...(all ?? []).filter(item => item.htmlUrl !== found.htmlUrl)]);
          choose(found);
        } else void load([source], true);
      }}>{repoName().trim() ? t("useThisRepo") : t("showRepos")}</button>
    </div>
  );

  const form = () => (
    <form class="connect-form" onSubmit={event => { event.preventDefault(); void connect(); }}>
      <Show when={needsFile()}>
        <p class="trouble" role="alert">{t("noFileFound")}</p>
        <label>{t("fileLabel")}<input value={file()} onInput={event => setFile(event.currentTarget.value)} placeholder="src/i18n/en.json" autocomplete="off" spellcheck={false} /></label>
      </Show>
      <div>
        <p class="label">{t("intoWhich")}</p>
        <div class="chips"><For each={offers}>{locale => <button type="button" class="chip" aria-pressed={wanted().includes(locale) ? "true" : "false"} onClick={() => toggle(locale)}>{nameOf(locale)}</button>}</For></div>
      </div>
      <Show when={failed()}><p class="trouble" role="alert">{failed()}</p></Show>
      <div class="actions">
        <button type="submit" class="primary" disabled={Boolean(doing())}>{doing() || (wanted().length ? t("connectAndTranslate") : t("connectOnly"))}</button>
        <button type="button" class="plain" disabled={Boolean(doing())} onClick={() => choose(undefined)}>{t("cancel")}</button>
      </div>
      <p class="hint">{wanted().length ? t("connectHint") : t("connectOnlyHint")}</p>
      <details class="more">
        <summary>{t("moreOptions")}<Icon name="down" size={12} /></summary>
        <div class="pair">
          <label>{t("nameInSchmaeh")}<input value={name()} onInput={event => setName(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
          <label>{t("branch")}<input value={branch()} onInput={event => setBranch(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
        </div>
        <div class="pair">
          <Show when={!needsFile()} fallback={<span />}><label>{t("fileLabelOptional")}<input value={file()} onInput={event => setFile(event.currentTarget.value)} placeholder={t("fileFinds")} autocomplete="off" spellcheck={false} /></label></Show>
          <label>{t("channel")}<input value={channel()} onInput={event => setChannel(event.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
        </div>
        <p class="hint">{t("channelHint")}</p>
      </details>
    </form>
  );

  return (
    <div class="page connect">
      <header class="head">
        <h1>{props.first ? t("connectFirstTitle") : t("connectTitle")}</h1>
        <p class="lead">{props.first ? t("connectFirstText") : t("connectText")}</p>
      </header>

      <Show when={linked().length} fallback={
        <section class="calm"><h2>{t("noAccountTitle")}</h2><p class="hint">{t("noAccountText", { provider: auth()?.providerName ?? "OAuth" })}</p>{other()}</section>
      }>
        <Show when={(repos()?.length ?? 0) > 5}>
          <label class="find"><Icon name="search" /><input type="search" value={filter()} placeholder={t("findRepo")} aria-label={t("findRepo")} onInput={event => setFilter(event.currentTarget.value)} /></label>
        </Show>
      </Show>
      <For each={failures()}>{message => <p class="trouble" role="alert">{message} <button type="button" class="link" onClick={() => void load(linked())}>{t("tryAgain")}</button></p>}</For>
      <Show when={repos()} fallback={<Show when={linked().length}><Waiting lines={4} /></Show>}>
        <ul class="repos">
          <For each={shown()} keyed={repo => repo.htmlUrl} fallback={<Show when={linked().length && !failures().length}><li class="hint">{filter() ? t("nothingFound", { query: filter() }) : t("noRepos")}</li></Show>}>{repo => (
            <li data-open={chosen()?.htmlUrl === repo().htmlUrl ? "" : undefined}>
              <Show when={connected(repo())} fallback={
                <button type="button" class="repo" aria-expanded={chosen()?.htmlUrl === repo().htmlUrl ? "true" : "false"} onClick={() => choose(chosen()?.htmlUrl === repo().htmlUrl ? undefined : repo())}>
                  <strong>{repo().name}</strong>
                  <span>{repo().description || repo().fullName}</span>
                  <span class="hint">{before(repo()) ? t("connectedBefore") : `${serviceName(repo().source.provider)}${repo().isPrivate ? `, ${t("private")}` : ""}`}</span>
                </button>
              }>
                {project => <div class="repo known"><strong>{repo().name}</strong><span>{t("alreadyConnected")}</span><AppName project={project().project} link /></div>}
              </Show>
              <Show when={chosen()?.htmlUrl === repo().htmlUrl}>
                <Show when={before(repo())} fallback={form()}>
                  {gone => (
                    <div class="connect-form">
                      <p>{gone().languages.length ? t("goneKept", { languages: gone().languages.map(item => item.name).join(", ") }) : t("goneKeptNone")}</p>
                      <div class="actions"><button type="button" class="primary" onClick={() => void reconnect(gone().project)}>{t("bringBack")}</button><button type="button" class="plain" onClick={() => choose(undefined)}>{t("cancel")}</button></div>
                    </div>
                  )}
                </Show>
              </Show>
            </li>
          )}</For>
        </ul>
      </Show>
      <Show when={linked().length}>
        <details class="more"><summary>{t("otherAccount")}<Icon name="down" size={12} /></summary>{other()}</details>
      </Show>
    </div>
  );
}
