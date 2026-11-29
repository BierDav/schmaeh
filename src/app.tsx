import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Catalog, Entry } from "../packages/client/src/protocol";
import { compatible, placeholders, wellFormed } from "../packages/client/src/protocol";
import mark from "./assets/mark.svg";
import { buildCatalog, initLocale, languages, locale, setLocale, t, tx, type Message } from "./i18n";
import { project as selfProject } from "./i18n/catalog";
import { ConnectionWizard, type AuthConfig, type ProjectConnection } from "./wizard";

type Draft = { key: string; value: string; reviewed: boolean };
type Workspace = { project: string; channel: string; catalog: string; locale: string; token: string };
type ImportResult = { catalog: string; entries: number };
type Item = { key: string } & Exclude<Entry, { kind: "local" }>;
type State = "missing" | "draft" | "approved";
type Filter = State | "all";
const pageSize = 20;
const writes = { ownedWrite: true };
const placeholderPattern = /(\{\{\s*\w+\s*\}\})/g;
const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

async function request<T>(url: string, token: string, method = "GET", data?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? t("requestFailed", { status: response.status }));
  return result;
}

function base({ project, catalog }: Workspace) {
  return `/api/projects/${encodeURIComponent(project)}/catalogs/${encodeURIComponent(catalog)}`;
}

function stateOf(draft: Draft | undefined): State {
  return draft?.reviewed ? "approved" : draft ? "draft" : "missing";
}

/** Mirrors the server's placeholder rules so a reviewer sees a rejection before saving. */
function problemWith(item: Item, value: string): string {
  if (!value) return "";
  if (!wellFormed(value)) return t("brokenCharacter");
  if (compatible(item, value)) return "";
  if (item.kind === "icu") {
    const names = item.args.map(arg => arg.name).join(", ");
    return names ? t("icuArguments", { names }) : t("icuChoices");
  }
  const expected = item.kind === "template" ? placeholders(item.source) : [];
  const found = placeholders(value);
  const missing = expected.filter(name => !found.includes(name));
  const extra = found.filter(name => !expected.includes(name));
  if (missing.length) return t("keepPlaceholders", { placeholders: missing.map(name => `{{${name}}}`).join(", ") });
  if (extra.length) return t("removePlaceholders", { placeholders: extra.map(name => `{{${name}}}`).join(", ") });
  return t("doubleBraces");
}

function Marked(props: { text: string; template: boolean }) {
  return (
    <Show when={props.template} fallback={props.text}>
      <For each={props.text.split(placeholderPattern)}>{(part, index) =>
        index() % 2 ? <span class="token">{part}</span> : part
      }</For>
    </Show>
  );
}

function Row(props: {
  item: Item; draft: Draft | undefined; locale: string; sourceLocale: string; busy: boolean;
  onSave: (key: string, value: string, reviewed: boolean, advance: boolean) => Promise<boolean>;
}) {
  const [edited, setEdited] = createSignal<string | undefined>(undefined, writes);
  const saved = () => props.draft?.value ?? "";
  const value = () => edited() ?? saved();
  const dirty = () => edited() !== undefined && edited() !== saved();
  const problem = createMemo(() => problemWith(props.item, value()));
  const state = () => stateOf(props.draft);
  const id = () => `m-${props.item.key}`;
  let form!: HTMLFormElement;
  let advance = false;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const reviewed = (event.submitter as HTMLButtonElement | null)?.value === "review";
    const next = advance;
    advance = false;
    if (problem()) return;
    void props.onSave(props.item.key, value(), reviewed, next).then(ok => { if (ok) setEdited(undefined); });
  }

  function keys(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey)) return;
    const choice = event.key === "Enter" ? "review" : event.key.toLowerCase() === "s" ? "draft" : "";
    if (!choice) return;
    event.preventDefault();
    advance = choice === "review";
    form.requestSubmit(form.querySelector<HTMLButtonElement>(`button[value="${choice}"]`));
  }

  return (
    <li class="row" data-key={props.item.key} data-state={state()} data-dirty={dirty() ? "" : undefined}>
      <form ref={form} onSubmit={submit}>
        <div class="row-head">
          <div class="message-key">
            <code class="key">{props.item.key}</code>
            <Show when={props.item.kind === "icu"}><span class="message-format">{t("icuFunction")}</span></Show>
          </div>
          <span class="state">
            <span class="pip" aria-hidden="true" />
            {t(state())}
            <Show when={dirty()}><span class="unsaved">{t("unsaved")}</span></Show>
          </span>
        </div>
        <div class="pair">
          <div class="side source">
            <span class="side-locale" aria-hidden="true">{props.sourceLocale}</span>
            <p id={`${id()}-source`} lang={props.sourceLocale}><Marked text={props.item.source} template={props.item.kind === "template"} /></p>
          </div>
          <div class="side target">
            <span class="side-locale" aria-hidden="true">{props.locale}</span>
            <textarea
              name="translation" lang={props.locale} rows={2} required
              aria-label={t("translationOf", { key: props.item.key, locale: props.locale })}
              aria-describedby={`${id()}-source${problem() ? ` ${id()}-problem` : ""}`}
              aria-invalid={problem() ? "true" : undefined}
              placeholder={state() === "missing" ? t("writeTranslation") : undefined}
              value={value()}
              onInput={event => setEdited(event.currentTarget.value)}
              onKeyDown={keys}
            />
            <Show when={problem()}><p class="problem" id={`${id()}-problem`}>{problem()}</p></Show>
          </div>
        </div>
        <div class="row-actions">
          <button type="submit" class="quiet" value="draft" disabled={props.busy || !value() || !!problem()}>{t("saveDraft")}</button>
          <button type="submit" class="approve" value="review" disabled={props.busy || !value() || !!problem()}>{t("approveVerb")}</button>
        </div>
      </form>
    </li>
  );
}

export function App() {
  const [health, setHealth] = createSignal<"healthChecking" | "healthConnected" | "healthDatabaseUnavailable" | "healthServerUnavailable">("healthChecking", writes);
  const [auth, setAuth] = createSignal<AuthConfig>({ enabled: false, giteaUrl: "https://gitea.quickme.at", user: null }, writes);
  const [connections, setConnections] = createSignal<ProjectConnection[]>([], writes);
  const [wizardOpen, setWizardOpen] = createSignal(false, writes);
  const [formProject, setFormProject] = createSignal("heller", writes);
  const [formLocale, setFormLocale] = createSignal("de-AT", writes);
  const [formChannel, setFormChannel] = createSignal("stable", writes);
  const [workspace, setWorkspace] = createSignal<Workspace | undefined>(undefined, writes);
  const [catalogId, setCatalogId] = createSignal("", writes);
  const [catalog, setCatalog] = createSignal<Catalog | undefined>(undefined, writes);
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({}, writes);
  const [search, setSearch] = createSignal("", writes);
  const [filter, setFilter] = createSignal<Filter>("all", writes);
  const [page, setPage] = createSignal(0, writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [notice, setNotice] = createSignal<Message[]>([], writes);
  const [error, setError] = createSignal("", writes);
  let running = false;
  let searchField: HTMLInputElement | undefined;

  async function loadConnections(token = "") {
    try {
      const result = await request<{ connections: ProjectConnection[] }>("/api/connections", token);
      setConnections(result.connections ?? []);
    } catch {
      // Unauthenticated or DB unavailable; ignore silently until signed in.
    }
  }

  onSettled(() => {
    void initLocale();
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get("authError");
    if (authErr) {
      setError(authErr);
      params.delete("authError");
      const clean = params.toString();
      window.history.replaceState({}, "", clean ? `/?${clean}` : "/");
    }
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal }).then(
      response => { setHealth(response.ok ? "healthConnected" : "healthDatabaseUnavailable"); },
      () => { if (!controller.signal.aborted) setHealth("healthServerUnavailable"); },
    );
    void fetch("/api/auth/config", { signal: controller.signal, credentials: "same-origin" })
      .then(res => (res.ok ? res.json() : undefined))
      .then((cfg: AuthConfig | undefined) => {
        if (!cfg) return;
        setAuth(cfg);
        if (cfg.user) void loadConnections();
      })
      .catch(() => {});
    const slash = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || !searchField) return;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      searchField.focus();
    };
    document.addEventListener("keydown", slash);
    return () => { controller.abort(); document.removeEventListener("keydown", slash); };
  });

  async function work(task: () => Promise<void>): Promise<boolean> {
    if (running) return false;
    running = true;
    setBusy(true);
    setError("");
    setNotice([]);
    try { await task(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : t("unexpectedError")); return false; }
    finally { running = false; setBusy(false); }
  }

  async function refresh(ws: Workspace) {
    const result = await request<{ drafts: Draft[] }>(`${base(ws)}/drafts/${encodeURIComponent(ws.locale)}`, ws.token);
    setDrafts(Object.fromEntries(result.drafts.map(draft => [draft.key, draft])));
  }

  function connect(event: SubmitEvent) {
    event.preventDefault();
    const formElement = event.currentTarget as HTMLFormElement;
    const input = new FormData(formElement);
    const ws: Workspace = {
      project: String(input.get("project")).trim(), channel: String(input.get("channel")).trim(),
      catalog: String(input.get("catalog")).trim(), locale: String(input.get("locale")).trim(),
      token: String(input.get("token") ?? ""),
    };
    const file = input.get("file");
    void work(async () => {
      if (file instanceof File && file.size) {
        const imported = await request<ImportResult>(`/api/projects/${encodeURIComponent(ws.project)}/catalogs`, ws.token, "POST", JSON.parse(await file.text()));
        ws.catalog = imported.catalog;
        setCatalogId(ws.catalog);
      }
      if (!ws.catalog && ws.project === selfProject) ws.catalog = buildCatalog;
      if (!ws.catalog) throw new Error(t("catalogRequired"));
      const source = await request<Catalog>(base(ws), ws.token);
      await refresh(ws);
      setWorkspace(ws);
      setCatalog(source);
      setSearch("");
      setFilter("all");
      setPage(0);
      setNotice([["workspaceOpened", { project: ws.project, locale: ws.locale }]]);
      formElement.closest("details")?.removeAttribute("open");
    });
  }

  const items = createMemo(() => Object.entries(catalog()?.entries ?? {}).flatMap(([key, entry]): Item[] =>
    entry.kind === "local" ? [] : [{ key, ...entry }]));
  const unbound = () => Object.keys(catalog()?.entries ?? {}).length - items().length;
  const counts = createMemo(() => {
    const result: Record<State, number> = { missing: 0, draft: 0, approved: 0 };
    for (const item of items()) result[stateOf(drafts()[item.key])]++;
    return result;
  });
  const filtered = createMemo(() => {
    const query = search().toLowerCase().trim();
    const status = filter();
    return items().filter(item =>
      (status === "all" || stateOf(drafts()[item.key]) === status) &&
      (!query || item.key.toLowerCase().includes(query) || item.source.toLowerCase().includes(query)));
  });
  const pages = () => Math.max(1, Math.ceil(filtered().length / pageSize));
  createEffect(pages, total => { setPage(current => Math.min(current, total - 1)); });
  const visible = createMemo(() => filtered().slice(page() * pageSize, (page() + 1) * pageSize));
  const reviewedCount = createMemo(() => Object.values(drafts()).filter(draft => draft.reviewed).length);
  const draftCandidates = () => visible().filter(entry => !Object.hasOwn(drafts(), entry.key)).map(entry => entry.key);
  const share = (n: number) => `${items().length ? (n / items().length) * 100 : 0}%`;

  function focusRow(key: string | undefined, fallbackIndex: number) {
    requestAnimationFrame(() => {
      const rows = document.querySelectorAll<HTMLElement>(".rows > .row");
      const row = (key && document.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(key)}"]`)) || rows[fallbackIndex];
      row?.querySelector("textarea")?.focus();
    });
  }

  function save(key: string, value: string, reviewed: boolean, advance: boolean) {
    const ws = workspace();
    if (!ws) return Promise.resolve(false);
    const keys = visible().map(item => item.key);
    const index = keys.indexOf(key);
    return work(async () => {
      await request(`${base(ws)}/drafts/${encodeURIComponent(ws.locale)}`, ws.token, "PUT",
        { messages: { [key]: value }, reviewed });
      await refresh(ws);
      setNotice([[reviewed ? "approvedKey" : "savedKey", { key }]]);
      if (advance) focusRow(keys[index + 1], filter() === "all" ? index + 1 : index);
    });
  }

  function generate() {
    const ws = workspace();
    if (!ws) return;
    const keys = draftCandidates();
    if (!keys.length) return;
    void work(async () => {
      const result = await request<{ saved: string[]; rejected: string[]; reused: number; error?: string }>(
        `${base(ws)}/generate/${encodeURIComponent(ws.locale)}`, ws.token, "POST", { keys });
      await refresh(ws);
      const messages: Message[] = [["generated", { saved: result.saved.length, reused: result.reused }]];
      if (result.rejected.length) messages.push(["generateRejected", { count: result.rejected.length }]);
      setNotice(messages);
      if (result.error) setError(result.error);
    });
  }

  function publish() {
    const ws = workspace();
    if (!ws) return;
    void work(async () => {
      const result = await request<{ published: number }>(`${base(ws)}/publish/${encodeURIComponent(ws.locale)}`, ws.token,
        "POST", { channel: ws.channel });
      setNotice([["published", { count: result.published, channel: ws.channel }]]);
    });
  }

  function choose(next: Filter) {
    setFilter(next);
    setPage(0);
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    setAuth(current => ({ ...current, user: null }));
    setConnections([]);
    setWizardOpen(false);
  }

  function applyConnection(conn: ProjectConnection) {
    setFormProject(conn.project);
    setFormLocale(conn.default_locale);
    setFormChannel(conn.default_channel);
  }

  const connectForm = () => (
    <form class="connect" onSubmit={connect}>
      <label>{t("project")}<input name="project" value={workspace()?.project ?? formProject()} onInput={e => setFormProject(e.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
      <div class="pair-fields">
        <label>{t("targetLocale")}<input name="locale" value={workspace()?.locale ?? formLocale()} onInput={e => setFormLocale(e.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
        <label>{t("channel")}<input name="channel" value={workspace()?.channel ?? formChannel()} onInput={e => setFormChannel(e.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
      </div>
      <Show when={!auth().user}>
        <label>{t("adminToken")}<input name="token" type="password" value={workspace()?.token ?? ""} autocomplete="off" required /></label>
      </Show>
      <fieldset class="source-choice">
        <legend>{t("catalog")}</legend>
        <label>{t("importFile")}<input name="file" type="file" accept=".json,application/json" /></label>
        <label>{t("openByDigest")}
          <input name="catalog" class="mono" placeholder={t("digestPlaceholder")} value={catalogId()} autocomplete="off" spellcheck={false} />
        </label>
      </fieldset>
      <button type="submit" class="primary" disabled={busy()}>{t("openWorkspace")}</button>
    </form>
  );

  return (
    <div class="app">
      <header class="chrome">
        <a class="brand" href="/">
          <img src={mark} alt="" width="28" height="28" />
          <span>Schmäh</span>
        </a>
        <div class="chrome-tools">
          <details class="profile-menu">
            <summary class="profile-trigger" aria-label={auth().user ? (auth().user?.name || auth().user?.username || "Profile") : t("language")}>
              <Show
                when={auth().user?.picture}
                fallback={
                  <span class="avatar" aria-hidden="true">
                    {(auth().user?.name || auth().user?.username || auth().user?.email || "S").slice(0, 1).toUpperCase()}
                  </span>
                }
              >
                {src => <img class="avatar-img" src={src()} alt="" width="28" height="28" />}
              </Show>
              <span class="profile-name">
                {auth().user ? (auth().user?.name || auth().user?.username || auth().user?.email) : (auth().enabled ? t("signInWith", { provider: auth().providerName ?? "Quickme" }) : languages[locale()])}
              </span>
            </summary>
            <div class="profile-popover">
              <Show when={auth().user}>
                {user => (
                  <div class="profile-info">
                    <strong>{user().name || user().username || user().sub}</strong>
                    <Show when={user().email}><span class="hint">{user().email}</span></Show>
                  </div>
                )}
              </Show>
              <label class="profile-lang">
                {t("language")}
                <select aria-label={t("language")} value={locale()} onChange={event => { void setLocale(event.currentTarget.value); }}>
                  <For each={Object.entries(languages)}>{([tag, name]) => <option value={tag} lang={tag}>{name}</option>}</For>
                </select>
              </label>
              <Show when={auth().enabled}>
                <Show
                  when={auth().user}
                  fallback={
                    <a class="auth-link profile-action" href="/api/auth/login">
                      {t("signInWith", { provider: auth().providerName ?? "Quickme" })}
                    </a>
                  }
                >
                  <button type="button" class="quiet profile-action" onClick={() => void signOut()}>{t("signOut")}</button>
                </Show>
              </Show>
            </div>
          </details>
        </div>
      </header>

      <div class="shell" data-open={workspace() ? "" : undefined}>
        <aside class="rail" aria-label={t("workspace")}>
          <Show when={workspace()} fallback={
            <section class="setup">
              <div class="projects-head">
                <h1>{t("projectsTitle")}</h1>
                <Show when={auth().user}>
                  <button type="button" class="primary" onClick={() => setWizardOpen(true)}>{t("connectRepository")}</button>
                </Show>
              </div>
              <Show
                when={auth().user || !auth().enabled}
                fallback={
                  <div class="projects-empty">
                    <p class="lede">{t("projectsSignInHint")}</p>
                    <a class="auth-link" href="/api/auth/login">
                      {t("signInWith", { provider: auth().providerName ?? "Quickme" })}
                    </a>
                  </div>
                }
              >
                <Show
                  when={connections().length > 0}
                  fallback={
                    <div class="projects-empty">
                      <p class="lede">{t("projectsEmpty")}</p>
                      <Show when={!auth().user}>
                        <button type="button" class="primary" onClick={() => setWizardOpen(true)}>{t("connectRepository")}</button>
                      </Show>
                    </div>
                  }
                >
                  <ul class="connection-list">
                    <For each={connections()}>{conn => (
                      <li>
                        <button type="button" class="connection-item" onClick={() => applyConnection(conn)}>
                          <strong>{conn.project}</strong>
                          <span class="connection-meta">{conn.provider} · {conn.owner}/{conn.repo} ({conn.branch})</span>
                          <span class="connection-meta">{conn.default_locale} · {conn.default_channel}</span>
                        </button>
                      </li>
                    )}</For>
                  </ul>
                </Show>
              </Show>
              <details class="switch">
                <summary>{t("manualCatalog")}</summary>
                {connectForm()}
              </details>
            </section>
          }>{ws =>
            <>
              <section class="context">
                <h1>{ws().project}</h1>
                <p class="direction">
                  <span lang={catalog()?.sourceLocale}>{catalog()?.sourceLocale}</span>
                  <span class="arrow" aria-hidden="true">→</span><span class="visually-hidden">{t("to")}</span>
                  <span lang={ws().locale}>{ws().locale}</span>
                </p>
                <dl>
                  <div><dt>{t("channel")}</dt><dd>{ws().channel}</dd></div>
                  <div><dt>{t("catalog")}</dt><dd><code title={ws().catalog}>{ws().catalog.slice(0, 12)}</code></dd></div>
                </dl>
              </section>

              <section class="progress" aria-label={t("reviewProgress")}>
                <div class="meter" role="img"
                  aria-label={t("progressSummary", { ...counts(), total: items().length })}>
                  <span class="seg approved" style={{ width: share(counts().approved) }} />
                  <span class="seg draft" style={{ width: share(counts().draft) }} />
                </div>
                <p>{tx("approvedOf", { approved: <strong>{counts().approved}</strong>, total: String(items().length) })}</p>
                <Show when={unbound()}><p class="hint">{t("unboundFunctions", { count: unbound() })}</p></Show>
              </section>

              <section class="publish">
                <button type="button" class="publish-button" onClick={publish} disabled={busy() || !reviewedCount()}>
                  {t("publishButton", { count: reviewedCount(), channel: ws().channel })}
                </button>
                <p class="hint">{t("publishHint")}</p>
              </section>

              <details class="switch">
                <summary>{t("changeWorkspace")}</summary>
                {connectForm()}
              </details>
            </>
          }</Show>
          <div class="feedback" aria-live="polite">
            <Show when={busy()}><p class="working">{t("working")}</p></Show>
            <Show when={notice().length}><p class="notice">{notice().map(message => t(...message)).join(" ")}</p></Show>
            <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
          </div>
        </aside>

        <main class="stage" aria-busy={busy() ? "true" : undefined}>
          <Show when={wizardOpen()} fallback={
          <Show when={workspace()} fallback={
            <section class="welcome">
              <img src={mark} alt="" width="96" height="96" />
              <h2>{t("welcome")}</h2>
              <ol class="flow">
                <li>{tx("importStep", { action: <strong>{t("importVerb")}</strong> })}</li>
                <li>{tx("translateStep", { action: <strong>{t("translateVerb")}</strong> })}</li>
                <li>{tx("approveStep", { action: <strong>{t("approveVerb")}</strong> })}</li>
              </ol>
              <Show when={auth().user}>
                <button type="button" class="primary" onClick={() => setWizardOpen(true)}>{t("connectRepository")}</button>
              </Show>
            </section>
          }>
            <div class="toolbar">
              <label class="search">
                <span class="visually-hidden">{t("search")}</span>
                <input ref={el => { searchField = el; }} type="search" placeholder={t("search")} value={search()}
                  onInput={event => { setSearch(event.currentTarget.value); setPage(0); }}
                  onKeyDown={event => { if (event.key === "Escape" && search()) { event.preventDefault(); setSearch(""); setPage(0); } }} />
                <kbd aria-hidden="true">/</kbd>
              </label>
              <button type="button" class="quiet" onClick={generate} disabled={busy() || !draftCandidates().length}>
                {draftCandidates().length ? t("generate", { count: draftCandidates().length }) : t("nothingMissing")}
              </button>
            </div>

            <fieldset class="filters">
              <legend class="visually-hidden">{t("showMessages")}</legend>
              <For each={["all", "missing", "draft", "approved"] as const}>{option =>
                <label data-option={option}>
                  <input type="radio" name="status" value={option} checked={filter() === option} onChange={() => choose(option)} />
                  <span>{t(option)}</span>
                  <span class="count">{option === "all" ? items().length : counts()[option]}</span>
                </label>
              }</For>
            </fieldset>

            <div class="columns" aria-hidden="true">
              <span>{t("sourceColumn", { locale: catalog()?.sourceLocale ?? "" })}</span>
              <span>{t("translationColumn", { locale: workspace()?.locale ?? "" })}</span>
            </div>

            <ul class="rows" aria-label={t("messages")}>
              <For each={visible()} fallback={
                <li class="empty">
                  <Show when={search() || filter() !== "all"} fallback={<p>{t("noTranslatableMessages")}</p>}>
                    <p>{t("noMatches")}</p>
                    <button type="button" class="quiet" onClick={() => { setSearch(""); choose("all"); }}>{t("showAll")}</button>
                  </Show>
                </li>
              }>{item =>
                <Row item={item} draft={drafts()[item.key]} locale={workspace()?.locale ?? ""}
                  sourceLocale={catalog()?.sourceLocale ?? ""} busy={busy()} onSave={save} />
              }</For>
            </ul>

            <nav class="pager" aria-label={t("pages")}>
              <p>{filtered().length
                ? t("range", { start: page() * pageSize + 1, end: Math.min((page() + 1) * pageSize, filtered().length), total: filtered().length })
                : t("noMessages")}</p>
              <button type="button" class="quiet" disabled={!page()} onClick={() => { setPage(page() - 1); scrollTo({ top: 0 }); }}>{t("previous")}</button>
              <span class="page-of">{t("pageOf", { current: page() + 1, total: pages() })}</span>
              <button type="button" class="quiet" disabled={(page() + 1) * pageSize >= filtered().length} onClick={() => { setPage(page() + 1); scrollTo({ top: 0 }); }}>{t("next")}</button>
            </nav>

            <p class="keys">
              {tx("shortcuts", { approve: <><kbd>{mod}</kbd><kbd>{t("enter")}</kbd></>, save: <><kbd>{mod}</kbd><kbd>S</kbd></> })}
            </p>
          </Show>
          }>
            <ConnectionWizard
              auth={auth()}
              token={workspace()?.token ?? ""}
              onClose={() => setWizardOpen(false)}
              onSaved={conn => {
                setWizardOpen(false);
                applyConnection(conn);
                setNotice([["connectionSaved", { project: conn.project, repo: `${conn.owner}/${conn.repo}` }]]);
                void loadConnections(workspace()?.token ?? "");
              }}
            />
          </Show>
        </main>
      </div>
    </div>
  );
}
