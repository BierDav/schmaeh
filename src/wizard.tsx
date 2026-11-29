import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { t } from "./i18n";

export type GitProvider = "gitea" | "github";

export type LinkedAccount = {
  provider: GitProvider;
  target: string;
  userId: string;
  username?: string;
  name?: string;
  email?: string;
  avatar?: string;
  host: string;
};

export type AuthUser = {
  sub: string;
  name?: string;
  email?: string;
  username?: string;
  picture?: string;
  provider: string;
  linkedAccounts: Partial<Record<GitProvider, LinkedAccount>>;
};

export type AuthConfig = {
  enabled: boolean;
  providerId?: string;
  providerName?: string;
  issuer?: string;
  giteaUrl: string;
  user: AuthUser | null;
};

export type GitRepo = {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  description: string;
};

export type ProjectConnection = {
  project: string;
  provider: GitProvider;
  host: string;
  owner: string;
  repo: string;
  branch: string;
  catalog_path: string;
  default_channel: string;
  default_locale: string;
  linked_user_id: string | null;
  linked_username: string | null;
  updated_at: string;
};

const writes = { ownedWrite: true };

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "project";
}

export function ConnectionWizard(props: {
  auth: AuthConfig;
  token: string;
  onClose: () => void;
  onSaved: (connection: ProjectConnection) => void;
}) {
  const linkedGitea = () => props.auth.user?.linkedAccounts?.gitea;
  const linkedGithub = () => props.auth.user?.linkedAccounts?.github;
  const initial = untrack(() => {
    const gitea = linkedGitea();
    const github = linkedGithub();
    const provider: GitProvider = gitea ? "gitea" : github ? "github" : "gitea";
    return {
      provider,
      host: provider === "github" ? "https://github.com" : (gitea?.host ?? props.auth.giteaUrl),
      owner: (provider === "github" ? github?.username : gitea?.username) ?? props.auth.user?.username ?? "",
    };
  });

  const [step, setStep] = createSignal<1 | 2 | 3>(1, writes);
  const [provider, setProvider] = createSignal<GitProvider>(initial.provider, writes);
  const [host, setHost] = createSignal(initial.host, writes);
  const [owner, setOwner] = createSignal(initial.owner, writes);
  const [gitToken, setGitToken] = createSignal("", writes);
  const [repos, setRepos] = createSignal<GitRepo[]>([], writes);
  const [repoSearch, setRepoSearch] = createSignal("", writes);
  const [loadingRepos, setLoadingRepos] = createSignal(false, writes);
  const [repoError, setRepoError] = createSignal("", writes);

  const [selectedRepo, setSelectedRepo] = createSignal("", writes);
  const [project, setProject] = createSignal("", writes);
  const [branch, setBranch] = createSignal("main", writes);
  const [channel, setChannel] = createSignal("stable", writes);
  const [targetLocale, setTargetLocale] = createSignal("de-AT", writes);
  const [catalogPath, setCatalogPath] = createSignal("", writes);
  const [saving, setSaving] = createSignal(false, writes);
  const [saveError, setSaveError] = createSignal("", writes);

  function selectProvider(next: GitProvider) {
    setProvider(next);
    const linked = next === "github" ? linkedGithub() : linkedGitea();
    setHost(next === "github" ? "https://github.com" : (linked?.host ?? props.auth.giteaUrl));
    setOwner(linked?.username ?? props.auth.user?.username ?? "");
    setRepos([]);
    setRepoError("");
  }

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (props.token) headers.Authorization = `Bearer ${props.token}`;
    if (gitToken().trim()) headers["X-Git-Token"] = gitToken().trim();
    return headers;
  }

  async function loadRepos() {
    setLoadingRepos(true);
    setRepoError("");
    try {
      const params = new URLSearchParams({
        provider: provider(),
        host: host().trim(),
      });
      if (owner().trim()) params.set("owner", owner().trim());
      const res = await fetch(`/api/git/repos?${params.toString()}`, {
        credentials: "same-origin",
        headers: authHeaders(),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? t("requestFailed", { status: res.status }));
      setRepos(body.repos ?? []);
      setStep(2);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : t("unexpectedError"));
      setStep(2);
    } finally {
      setLoadingRepos(false);
    }
  }

  const filteredRepos = createMemo(() => {
    const q = repoSearch().trim().toLowerCase();
    if (!q) return repos();
    return repos().filter(r => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q));
  });

  function pickRepo(repo: GitRepo) {
    setOwner(repo.owner);
    setSelectedRepo(repo.name);
    setBranch(repo.defaultBranch || "main");
    setProject(toSlug(repo.name));
    setStep(3);
  }

  async function saveConnection(event: SubmitEvent) {
    event.preventDefault();
    const slugValue = toSlug(project());
    if (!slugValue || !owner().trim() || !selectedRepo().trim()) return;
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch(`/api/connections/${encodeURIComponent(slugValue)}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: authHeaders(),
        body: JSON.stringify({
          provider: provider(),
          host: host().trim(),
          owner: owner().trim(),
          repo: selectedRepo().trim(),
          branch: branch().trim() || "main",
          catalogPath: catalogPath().trim(),
          defaultChannel: channel().trim() || "stable",
          defaultLocale: targetLocale().trim() || "de-AT",
          linkedUsername: (provider() === "github" ? linkedGithub()?.username : linkedGitea()?.username) ?? owner().trim(),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? t("requestFailed", { status: res.status }));
      props.onSaved(body.connection as ProjectConnection);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("unexpectedError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section class="wizard" aria-label={t("wizardTitle")}>
      <div class="wizard-head">
        <div>
          <h2>{t("wizardTitle")}</h2>
          <p class="hint">{t("wizardSubtitle")}</p>
        </div>
        <button type="button" class="quiet" onClick={props.onClose}>{t("close")}</button>
      </div>

      <ol class="wizard-steps">
        <li data-active={step() === 1 ? "" : undefined} data-done={step() > 1 ? "" : undefined}>
          <span>1</span> {t("wizardStepAccount")}
        </li>
        <li data-active={step() === 2 ? "" : undefined} data-done={step() > 2 ? "" : undefined}>
          <span>2</span> {t("wizardStepRepo")}
        </li>
        <li data-active={step() === 3 ? "" : undefined}>
          <span>3</span> {t("wizardStepSettings")}
        </li>
      </ol>

      <Show when={step() === 1}>
        <div class="wizard-body">
          <div class="provider-grid">
            {(["gitea", "github"] as const).map(kind => {
              const linked = () => (kind === "gitea" ? linkedGitea() : linkedGithub());
              const label = kind === "gitea" ? "Gitea" : "GitHub";
              return (
                <button
                  type="button"
                  class="provider-card"
                  data-selected={provider() === kind ? "" : undefined}
                  onClick={() => selectProvider(kind)}
                >
                  <div class="provider-card-head">
                    <strong>{label}</strong>
                    <Show
                      when={linked()}
                      fallback={<span class="badge">{t("notLinked")}</span>}
                    >
                      <span class="badge linked">{t("linkedViaQuickme")}</span>
                    </Show>
                  </div>
                  <Show when={linked()} fallback={<p class="hint">{t("manualAccountHint")}</p>}>
                    {acc => (
                      <p class="hint">
                        <code>@{acc().username || acc().userId}</code> · {acc().host.replace(/^https?:\/\//, "")}
                      </p>
                    )}
                  </Show>
                </button>
              );
            })}
          </div>

          <div class="pair-fields">
            <label>
              {t("gitHost")}
              <input value={host()} onInput={e => setHost(e.currentTarget.value)} autocomplete="off" spellcheck={false} />
            </label>
            <label>
              {t("gitOwner")}
              <input value={owner()} onInput={e => setOwner(e.currentTarget.value)} placeholder="username" autocomplete="off" spellcheck={false} />
            </label>
          </div>

          <label>
            {t("gitTokenOptional")}
            <input
              type="password"
              value={gitToken()}
              onInput={e => setGitToken(e.currentTarget.value)}
              placeholder={t("gitTokenPlaceholder")}
              autocomplete="off"
            />
          </label>

          <div class="wizard-actions">
            <button type="button" class="primary" disabled={loadingRepos() || (!owner().trim() && !gitToken().trim())} onClick={() => void loadRepos()}>
              {loadingRepos() ? t("working") : t("wizardLoadRepos")}
            </button>
          </div>
        </div>
      </Show>

      <Show when={step() === 2}>
        <div class="wizard-body">
          <Show when={repoError()}>
            <p class="error" role="alert">{repoError()}</p>
          </Show>

          <Show when={repos().length > 0}>
            <label>
              {t("wizardFilterRepos")}
              <input
                type="search"
                value={repoSearch()}
                onInput={e => setRepoSearch(e.currentTarget.value)}
                placeholder="owner/repo"
              />
            </label>
            <ul class="repo-list">
              <For each={filteredRepos()}>{repo => (
                <li>
                  <button type="button" class="repo-item" onClick={() => pickRepo(repo)}>
                    <span class="repo-name">
                      <strong>{repo.fullName}</strong>
                      <Show when={repo.isPrivate}><span class="badge">{t("privateRepo")}</span></Show>
                    </span>
                    <Show when={repo.description}><span class="hint">{repo.description}</span></Show>
                  </button>
                </li>
              )}</For>
            </ul>
          </Show>

          <div class="manual-repo">
            <p class="hint">{t("wizardManualRepo")}</p>
            <div class="pair-fields">
              <label>
                {t("gitOwner")}
                <input value={owner()} onInput={e => setOwner(e.currentTarget.value)} autocomplete="off" spellcheck={false} />
              </label>
              <label>
                {t("gitRepo")}
                <input value={selectedRepo()} onInput={e => setSelectedRepo(e.currentTarget.value)} placeholder="heller" autocomplete="off" spellcheck={false} />
              </label>
            </div>
          </div>

          <div class="wizard-actions">
            <button type="button" class="quiet" onClick={() => setStep(1)}>{t("previous")}</button>
            <button
              type="button"
              class="primary"
              disabled={!owner().trim() || !selectedRepo().trim()}
              onClick={() => {
                if (!project()) setProject(toSlug(selectedRepo()));
                setStep(3);
              }}
            >
              {t("next")}
            </button>
          </div>
        </div>
      </Show>

      <Show when={step() === 3}>
        <form class="wizard-body" onSubmit={saveConnection}>
          <p class="hint">
            <strong>{provider() === "gitea" ? "Gitea" : "GitHub"}</strong> · <code>{owner()}/{selectedRepo()}</code>
          </p>
          <div class="pair-fields">
            <label>
              {t("project")}
              <input value={project()} onInput={e => setProject(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
            </label>
            <label>
              {t("gitBranch")}
              <input value={branch()} onInput={e => setBranch(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
            </label>
          </div>
          <div class="pair-fields">
            <label>
              {t("targetLocale")}
              <input value={targetLocale()} onInput={e => setTargetLocale(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
            </label>
            <label>
              {t("channel")}
              <input value={channel()} onInput={e => setChannel(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
            </label>
          </div>
          <label>
            {t("catalogPathOptional")}
            <input
              value={catalogPath()}
              onInput={e => setCatalogPath(e.currentTarget.value)}
              placeholder="src/i18n/en.json"
              autocomplete="off"
              spellcheck={false}
            />
          </label>
          <Show when={saveError()}><p class="error" role="alert">{saveError()}</p></Show>
          <div class="wizard-actions">
            <button type="button" class="quiet" onClick={() => setStep(2)}>{t("previous")}</button>
            <button type="submit" class="primary" disabled={saving()}>
              {saving() ? t("working") : t("wizardSave")}
            </button>
          </div>
        </form>
      </Show>
    </section>
  );
}
