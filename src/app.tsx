import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Catalog, Entry } from "../packages/client/src/protocol";
import { compatible, placeholders, wellFormed } from "../packages/client/src/protocol";
import mark from "./assets/mark.svg";
import { initLocale, languages, locale, refreshUiLanguages, setLocale, t, tx, type Message } from "./i18n";
import { apiRequest, coalesce, connectProjectStream, dismissToast, inFlight, liveConnected, pushToast, toasts, traces } from "./live";
import { ConnectionWizard, type AuthConfig, type ProjectConnection } from "./wizard";

type Draft = { key: string; value: string; reviewed: boolean };
type Item = { key: string } & Exclude<Entry, { kind: "local" }>;
type State = "missing" | "translated";
type Filter = State | "all";
type Tab = "overview" | "translations" | "agents" | "models" | "settings";

type AiConfig = {
  configured: boolean;
  model: string;
  defaultModel: string;
  isCustom?: boolean;
  models: string[];
};

type JobLogEntry = { ts: string; level: "info" | "warn" | "error"; msg: string };

type TranslationJob = {
  id: string;
  locale: string;
  locale_name: string;
  status: "running" | "completed" | "cancelled" | "error";
  total_keys: number;
  completed_keys: number;
  failed_keys: number;
  current_chunk: number;
  total_chunks: number;
  message: string;
  logs?: JobLogEntry[];
  started_at: string;
  updated_at: string;
  finished_at: string | null;
};

type ProjectLocaleStatus = {
  locale: string;
  name: string;
  parentLocale: string;
  instructions: string;
  glossary: Record<string, string>;
  approved: number;
  draft: number;
  missing: number;
  publishedDigest: string | null;
};

type ProjectOverview = {
  connection: ProjectConnection & {
    auto_sync_enabled?: boolean;
    auto_sync_interval_minutes?: number;
    auto_translate_enabled?: boolean;
    last_maintenance_at?: string | null;
    last_maintenance_status?: string | null;
    last_maintenance_summary?: string | null;
  };
  latest: {
    catalog: string;
    commit: string | null;
    importedAt: string | null;
    sourceLocale: string;
    totalEntries: number;
    translatableEntries: number;
  } | null;
  locales: ProjectLocaleStatus[];
  jobs?: TranslationJob[];
  unusedKeys?: string[];
};

type LocalePreset = {
  locale: string;
  name: string;
  parentLocale: string;
  instructions: string;
  glossary?: Record<string, string>;
};

const LOCALE_PRESETS: LocalePreset[] = [
  {
    locale: "de-AT",
    name: "Österreichisches Deutsch",
    parentLocale: "de",
    instructions: "Use standard Austrian German vocabulary (e.g. Jänner, E-Mail, Sackerl where natural) with clear, modern UI copy.",
  },
  {
    locale: "de-AT-x-mundart",
    name: "Österreichische Mundart",
    parentLocale: "de-AT",
    instructions: "Authentic Austrian dialect (Mundart). Warm, friendly, informal 'du', natural spoken Austrian phrasing while keeping UI buttons short and immediately understandable.",
  },
  {
    locale: "de-AT-x-wien",
    name: "Wienerisch / Schmäh",
    parentLocale: "de-AT",
    instructions: "Viennese German with subtle Wiener Schmäh. Informal 'du', charming and concise UI copy (e.g. 'Passt', 'Leiwand', 'Ned gefunden') without sacrificing clarity.",
  },
  { locale: "de", name: "Deutsch", parentLocale: "", instructions: "" },
  { locale: "fr", name: "Français", parentLocale: "", instructions: "" },
  { locale: "es", name: "Español", parentLocale: "", instructions: "" },
  { locale: "it", name: "Italiano", parentLocale: "", instructions: "" },
];

const pageSize = 20;
const writes = { ownedWrite: true };
const placeholderPattern = /(\{\{\s*\w+\s*\}\})/g;
const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const LAST_PROJECT_KEY = "schmaeh.lastProject";

const catalogCache = new Map<string, Catalog>();

function request<T>(url: string, method = "GET", data?: unknown): Promise<T> {
  return apiRequest<T>(url, method, data);
}

function catalogUrl(project: string, catalogDigest: string) {
  return `/api/projects/${encodeURIComponent(project)}/catalogs/${encodeURIComponent(catalogDigest)}`;
}

function stateOf(draft: Draft | undefined): State {
  return draft ? "translated" : "missing";
}

function isDialect(tag: string): boolean {
  return tag.includes("-x-");
}

function parseGlossary(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of input.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function formatGlossary(glossary: Record<string, string>): string {
  return Object.entries(glossary).map(([k, v]) => `${k} = ${v}`).join("\n");
}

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
  onSave: (key: string, value: string, advance: boolean) => Promise<boolean>;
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
    const next = advance;
    advance = false;
    if (problem()) return;
    void props.onSave(props.item.key, value(), next).then(ok => { if (ok) setEdited(undefined); });
  }

  function keys(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey)) return;
    if (event.key !== "Enter" && event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    advance = event.key === "Enter";
    form.requestSubmit();
  }

  return (
    <li class="row" data-key={props.item.key} data-state={state() === "translated" ? "approved" : "missing"} data-dirty={dirty() ? "" : undefined}>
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
          <button type="submit" class="approve" disabled={props.busy || !value() || !!problem()}>{t("save")}</button>
        </div>
      </form>
    </li>
  );
}

export function App() {
  const [auth, setAuth] = createSignal<AuthConfig>({ enabled: false, giteaUrl: "https://gitea.quickme.at", user: null }, writes);
  const [connections, setConnections] = createSignal<ProjectConnection[]>([], writes);
  const [selectedProject, setSelectedProject] = createSignal<string>("", writes);
  const [overview, setOverview] = createSignal<ProjectOverview | undefined>(undefined, writes);
  const [tab, setTab] = createSignal<Tab>("overview", writes);
  const [activeLocale, setActiveLocale] = createSignal<string>("", writes);
  const [wizardOpen, setWizardOpen] = createSignal(false, writes);

  const [catalog, setCatalog] = createSignal<Catalog | undefined>(undefined, writes);
  const [catalogLoading, setCatalogLoading] = createSignal(false, writes);
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({}, writes);
  const [search, setSearch] = createSignal("", writes);
  const [filter, setFilter] = createSignal<Filter>("all", writes);
  const [page, setPage] = createSignal(0, writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [syncing, setSyncing] = createSignal(false, writes);
  const [inspectedJob, setInspectedJob] = createSignal<TranslationJob | undefined>(undefined, writes);
  const [allJobs, setAllJobs] = createSignal<TranslationJob[]>([], writes);
  const [aiConfig, setAiConfig] = createSignal<AiConfig | undefined>(undefined, writes);
  const [aiModelInput, setAiModelInput] = createSignal("", writes);
  const [aiModelSearch, setAiModelSearch] = createSignal("", writes);
  const [aiLoading, setAiLoading] = createSignal(false, writes);

  function setNotice(messages: Message[]) {
    if (!messages.length) return;
    pushToast(messages.map(m => t(...m)).join(" "), "success");
  }
  function setError(msg: string) {
    if (!msg) return;
    pushToast(msg, "error");
  }

  // Add/edit language form state
  const [langFormOpen, setLangFormOpen] = createSignal(false, writes);
  const [langTag, setLangTag] = createSignal("", writes);
  const [langName, setLangName] = createSignal("", writes);
  const [langParent, setLangParent] = createSignal("", writes);
  const [langInstructions, setLangInstructions] = createSignal("", writes);
  const [langGlossary, setLangGlossary] = createSignal("", writes);

  // Settings form state
  const [editBranch, setEditBranch] = createSignal("", writes);
  const [editChannel, setEditChannel] = createSignal("", writes);
  const [editCatalogPath, setEditCatalogPath] = createSignal("", writes);
  const [autoSync, setAutoSync] = createSignal(false, writes);
  const [autoInterval, setAutoInterval] = createSignal(1440, writes);
  const [autoTranslate, setAutoTranslate] = createSignal(false, writes);

  let running = false;
  let searchField: HTMLInputElement | undefined;
  let profileMenu: HTMLDetailsElement | undefined;
  let projectMenu: HTMLDetailsElement | undefined;
  let tasksMenu: HTMLDetailsElement | undefined;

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

  async function loadOverview(project: string) {
    setError("");
    try {
      const data = await request<ProjectOverview>(`/api/projects/${encodeURIComponent(project)}/overview`);
      setOverview(data);
      setEditBranch(data.connection.branch);
      setEditChannel(data.connection.default_channel);
      setEditCatalogPath(data.connection.catalog_path || "");
      setAutoSync(Boolean(data.connection.auto_sync_enabled));
      setAutoInterval(Number(data.connection.auto_sync_interval_minutes ?? 1440));
      setAutoTranslate(Boolean(data.connection.auto_translate_enabled));
      const current = activeLocale();
      if (!current || !data.locales.some(l => l.locale === current)) {
        setActiveLocale(data.locales[0]?.locale ?? "");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    }
  }

  async function selectProject(project: string, nextTab: Tab = "overview") {
    if (projectMenu) projectMenu.open = false;
    setWizardOpen(false);
    setSelectedProject(project);
    setTab(nextTab);
    setNotice([]);
    setError("");
    setLangFormOpen(false);
    setCatalog(undefined);
    setDrafts({});
    try { localStorage.setItem(LAST_PROJECT_KEY, project); } catch {}
    await loadOverview(project);
  }

  async function loadConnections(autoSelect = false) {
    try {
      const result = await request<{ connections: ProjectConnection[] }>("/api/connections");
      const list = result.connections ?? [];
      setConnections(list);
      if (autoSelect && list.length > 0 && !selectedProject()) {
        let preferred = "";
        try { preferred = localStorage.getItem(LAST_PROJECT_KEY) ?? ""; } catch {}
        const match = list.find(c => c.project === preferred) ?? list[0]!;
        await selectProject(match.project, "overview");
      }
    } catch {
      // Unauthenticated or DB unavailable; ignore silently until signed in.
    }
  }

  async function loadCatalogAndDrafts(project: string, catalogDigest: string, targetLocale: string) {
    if (!project || !catalogDigest || !targetLocale) return;
    const cacheKey = `${project}:${catalogDigest}`;
    const cached = catalogCache.get(cacheKey);
    if (cached) {
      setCatalog(cached);
    } else {
      setCatalogLoading(true);
      try {
        const fetched = await request<Catalog>(catalogUrl(project, catalogDigest));
        catalogCache.set(cacheKey, fetched);
        setCatalog(fetched);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t("unexpectedError"));
        setCatalogLoading(false);
        return;
      }
      setCatalogLoading(false);
    }
    try {
      const result = await request<{ drafts: Draft[] }>(
        `${catalogUrl(project, catalogDigest)}/drafts/${encodeURIComponent(targetLocale)}`,
      );
      setDrafts(Object.fromEntries(result.drafts.map(d => [d.key, d])));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    }
  }

  function openTranslations(targetLocale?: string) {
    const ov = overview();
    if (!ov) return;
    const loc = targetLocale || activeLocale() || ov.locales[0]?.locale || "";
    setActiveLocale(loc);
    setTab("translations");
    setSearch("");
    setFilter("all");
    setPage(0);
    if (ov.latest?.catalog && loc) {
      void loadCatalogAndDrafts(ov.connection.project, ov.latest.catalog, loc);
    }
  }

  async function syncFromGit() {
    const project = selectedProject();
    if (!project || syncing()) return;
    setSyncing(true);
    setError("");
    setNotice([]);
    try {
      const res = await request<{ catalog: string; entries: number; path: string }>(
        `/api/connections/${encodeURIComponent(project)}/sync`,
        "POST",
      );
      setNotice([["syncedCatalog", { entries: res.entries, path: res.path }]]);
      await loadOverview(project);
      if (tab() === "translations" && activeLocale()) {
        void loadCatalogAndDrafts(project, res.catalog, activeLocale());
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    } finally {
      setSyncing(false);
    }
  }

  function applyPreset(preset: LocalePreset) {
    setLangTag(preset.locale);
    setLangName(preset.name);
    setLangParent(preset.parentLocale);
    setLangInstructions(preset.instructions);
    setLangGlossary(preset.glossary ? formatGlossary(preset.glossary) : "");
  }

  function startEditLocale(loc: ProjectLocaleStatus) {
    setLangTag(loc.locale);
    setLangName(loc.name);
    setLangParent(loc.parentLocale);
    setLangInstructions(loc.instructions);
    setLangGlossary(formatGlossary(loc.glossary));
    setLangFormOpen(true);
  }

  function saveLanguage(event: SubmitEvent) {
    event.preventDefault();
    const project = selectedProject();
    const tagValue = langTag().trim();
    if (!project || !tagValue) return;
    void work(async () => {
      const saved = await request<{ locale: { locale: string; name: string } }>(
        `/api/projects/${encodeURIComponent(project)}/locales/${encodeURIComponent(tagValue)}`,
        "PUT",
        {
          name: langName().trim() || tagValue,
          parentLocale: langParent().trim(),
          instructions: langInstructions().trim(),
          glossary: parseGlossary(langGlossary()),
        },
      );
      setLangFormOpen(false);
      setLangTag("");
      setLangName("");
      setLangParent("");
      setLangInstructions("");
      setLangGlossary("");
      await loadOverview(project);
      setNotice([["languageSaved", { name: saved.locale.name, locale: saved.locale.locale }]]);
    });
  }

  function removeLanguage(targetLocale: string) {
    const project = selectedProject();
    if (!project) return;
    void work(async () => {
      await request(`/api/projects/${encodeURIComponent(project)}/locales/${encodeURIComponent(targetLocale)}`, "DELETE");
      await loadOverview(project);
      setNotice([["languageRemoved", { locale: targetLocale }]]);
    });
  }

  function saveSettings(event: SubmitEvent) {
    event.preventDefault();
    const conn = overview()?.connection;
    if (!conn) return;
    void work(async () => {
      await request(`/api/connections/${encodeURIComponent(conn.project)}`, "PUT", {
        provider: conn.provider,
        host: conn.host,
        owner: conn.owner,
        repo: conn.repo,
        branch: editBranch().trim() || "main",
        catalogPath: editCatalogPath().trim(),
        defaultChannel: editChannel().trim() || "stable",
      });
      await loadOverview(conn.project);
      await loadConnections(false);
      setNotice([["settingsSaved"]]);
    });
  }

  function saveMaintenance(event: SubmitEvent) {
    event.preventDefault();
    const project = selectedProject();
    if (!project) return;
    void work(async () => {
      await request(`/api/projects/${encodeURIComponent(project)}/maintenance`, "PUT", {
        autoSyncEnabled: autoSync(),
        autoSyncIntervalMinutes: autoInterval(),
        autoTranslateEnabled: autoTranslate(),
      });
      await loadOverview(project);
      setNotice([["maintenanceSaved"]]);
    });
  }

  function runMaintenanceNow() {
    const project = selectedProject();
    if (!project) return;
    void work(async () => {
      await request(`/api/projects/${encodeURIComponent(project)}/maintenance/run`, "POST");
      setNotice([["maintenanceStarted"]]);
      void loadOverview(project);
    });
  }

  function translateLocaleNow(targetLocale: string) {
    const project = selectedProject();
    if (!project || !targetLocale) return;
    void work(async () => {
      await request(`/api/projects/${encodeURIComponent(project)}/locales/${encodeURIComponent(targetLocale)}/translate`, "POST");
      setNotice([["maintenanceStarted"]]);
      void loadOverview(project);
    });
  }

  async function inspectJob(jobId: string) {
    const project = selectedProject();
    if (!project || !jobId) return;
    if (tasksMenu) tasksMenu.open = false;
    try {
      const res = await request<{ job: TranslationJob }>(`/api/projects/${encodeURIComponent(project)}/jobs/${encodeURIComponent(jobId)}`);
      setInspectedJob(res.job);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    }
  }

  async function loadAllJobs(project: string) {
    if (!project) return;
    try {
      const res = await request<{ jobs: TranslationJob[] }>(`/api/projects/${encodeURIComponent(project)}/jobs`);
      setAllJobs(res.jobs ?? []);
    } catch {}
  }

  function openAgentsPage() {
    if (tasksMenu) tasksMenu.open = false;
    setTab("agents");
    const project = selectedProject();
    if (project) void loadAllJobs(project);
  }

  async function cancelJob(jobId: string) {
    const project = selectedProject();
    if (!project || !jobId) return;
    try {
      await request(`/api/projects/${encodeURIComponent(project)}/jobs/${encodeURIComponent(jobId)}/cancel`, "POST");
      pushToast("Agent cancelled.", "info");
      void loadOverview(project);
      if (tab() === "agents") void loadAllJobs(project);
      if (inspectedJob()?.id === jobId) void inspectJob(jobId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    }
  }

  const runningJobs = createMemo(() => (overview()?.jobs ?? []).filter(j => j.status === "running"));
  const hasRunningAgents = createMemo(() =>
    overview()?.connection.last_maintenance_status === "running" || runningJobs().length > 0,
  );

  // Live SSE stream per selected project: updates overview, active drafts, agents list, and inspected job in real time.
  createEffect(selectedProject, project => {
    if (!project) return;
    // A bulk import sends an event per batch; refresh once at a time instead of once per event.
    const refreshOverview = coalesce(async () => {
      if (selectedProject() === project) await loadOverview(project);
    });
    const refreshDrafts = coalesce(async () => {
      const digest = overview()?.latest?.catalog;
      if (digest && selectedProject() === project) await loadCatalogAndDrafts(project, digest, activeLocale());
    });
    return connectProjectStream(project, evt => {
      refreshOverview();
      if (project === "schmaeh") void refreshUiLanguages();
      if (tab() === "agents") void loadAllJobs(project);
      if (evt.type === "drafts" && tab() === "translations" && evt.locale && evt.locale === activeLocale()) {
        refreshDrafts();
      }
      if (evt.jobId && inspectedJob()?.id === evt.jobId) {
        void inspectJob(evt.jobId);
      }
    });
  });

  function cleanupUnusedKeys() {
    const project = selectedProject();
    if (!project) return;
    void work(async () => {
      const res = await request<{ removedKeys: number; removedRows: number }>(
        `/api/projects/${encodeURIComponent(project)}/cleanup`,
        "POST",
      );
      await loadOverview(project);
      setNotice([["cleanupDone", { keys: res.removedKeys, rows: res.removedRows }]]);
    });
  }

  function disconnectProject() {
    const project = selectedProject();
    if (!project) return;
    void work(async () => {
      await request(`/api/connections/${encodeURIComponent(project)}`, "DELETE");
      setSelectedProject("");
      setOverview(undefined);
      setCatalog(undefined);
      setDrafts({});
      try { localStorage.removeItem(LAST_PROJECT_KEY); } catch {}
      await loadConnections(true);
    });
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
    void fetch("/api/auth/config", { signal: controller.signal, credentials: "same-origin" })
      .then(res => (res.ok ? res.json() : undefined))
      .then((cfg: AuthConfig | undefined) => {
        if (!cfg) return;
        setAuth(cfg);
        if (cfg.user || !cfg.enabled) void loadConnections(true);
      })
      .catch(() => {});
    const closeMenus = (event: MouseEvent) => {
      const target = event.target as Node;
      if (profileMenu?.open && !profileMenu.contains(target)) profileMenu.open = false;
      if (projectMenu?.open && !projectMenu.contains(target)) projectMenu.open = false;
      if (tasksMenu?.open && !tasksMenu.contains(target)) tasksMenu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (inspectedJob()) { setInspectedJob(undefined); return; }
        if (profileMenu?.open) { profileMenu.open = false; return; }
        if (projectMenu?.open) { projectMenu.open = false; return; }
        if (tasksMenu?.open) { tasksMenu.open = false; return; }
      }
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || !searchField) return;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      searchField.focus();
    };
    document.addEventListener("click", closeMenus);
    document.addEventListener("keydown", onKey);
    return () => {
      controller.abort();
      document.removeEventListener("click", closeMenus);
      document.removeEventListener("keydown", onKey);
    };
  });

  const items = createMemo(() => Object.entries(catalog()?.entries ?? {}).flatMap(([key, entry]): Item[] =>
    entry.kind === "local" ? [] : [{ key, ...entry }]));
  const counts = createMemo(() => {
    const result: Record<State, number> = { missing: 0, translated: 0 };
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
  const pct = (n: number, total: number) => `${total ? (n / total) * 100 : 0}%`;

  function focusRow(key: string | undefined, fallbackIndex: number) {
    requestAnimationFrame(() => {
      const rows = document.querySelectorAll<HTMLElement>(".rows > .row");
      const row = (key && document.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(key)}"]`)) || rows[fallbackIndex];
      row?.querySelector("textarea")?.focus();
    });
  }

  function save(key: string, value: string, advance: boolean) {
    const ov = overview();
    const loc = activeLocale();
    if (!ov?.latest?.catalog || !loc) return Promise.resolve(false);
    const project = ov.connection.project;
    const digest = ov.latest.catalog;
    const keys = visible().map(item => item.key);
    const index = keys.indexOf(key);
    return work(async () => {
      await request(`${catalogUrl(project, digest)}/drafts/${encodeURIComponent(loc)}`, "PUT", {
        messages: { [key]: value },
        reviewed: true,
      });
      setDrafts(current => ({ ...current, [key]: { key, value, reviewed: true } }));
      setNotice([["savedKey", { key }]]);
      if (advance) focusRow(keys[index + 1], filter() === "all" ? index + 1 : index);
      void loadOverview(project);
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
    setSelectedProject("");
    setOverview(undefined);
    setCatalog(undefined);
    setDrafts({});
    setWizardOpen(false);
  }

  async function loadAiConfig() {
    setAiLoading(true);
    try {
      const cfg = await request<AiConfig>("/api/ai/config");
      setAiConfig(cfg);
      setAiModelInput(cfg.model || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unexpectedError"));
    } finally {
      setAiLoading(false);
    }
  }

  function openModelsPage() {
    if (profileMenu) profileMenu.open = false;
    setTab("models");
    void loadAiConfig();
  }

  function saveAiModel(nextModel: string) {
    void work(async () => {
      const updated = await request<Omit<AiConfig, "models">>("/api/ai/config", "PUT", { model: nextModel.trim() });
      setAiConfig(current => ({
        configured: updated.configured,
        model: updated.model,
        defaultModel: updated.defaultModel,
        isCustom: updated.isCustom,
        models: current?.models ?? [],
      }));
      setAiModelInput(updated.model || "");
      pushToast(nextModel.trim() ? `Agent model set to ${updated.model}` : `Reset agent model to default (${updated.defaultModel})`, "success");
    });
  }

  const filteredAiModels = createMemo(() => {
    const models = aiConfig()?.models ?? [];
    const q = aiModelSearch().trim().toLowerCase();
    if (!q) return models;
    return models.filter(m => m.toLowerCase().includes(q));
  });

  return (
    <div class="app">
      <header class="chrome">
        <div class="chrome-left">
          <a class="brand" href="/" onClick={e => { e.preventDefault(); setWizardOpen(false); if (selectedProject()) setTab("overview"); }}>
            <img src={mark} alt="" width="26" height="26" />
            <span>Schmäh</span>
          </a>

          <Show when={auth().user || !auth().enabled}>
            <span class="chrome-sep" aria-hidden="true">/</span>
            <details class="project-switcher" ref={el => { projectMenu = el; }}>
              <summary class="project-trigger">
                <span class="project-trigger-name">{selectedProject() || t("selectProject")}</span>
                <svg class="chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </summary>
              <div class="project-popover">
                <Show when={connections().length > 0}>
                  <div class="project-list" role="listbox" aria-label={t("projectsTitle")}>
                    <For each={connections()}>{conn => (
                      <button
                        type="button"
                        class="project-option"
                        data-active={selectedProject() === conn.project ? "" : undefined}
                        onClick={() => void selectProject(conn.project, tab())}
                      >
                        <div>
                          <strong>{conn.project}</strong>
                          <span class="hint">{conn.owner}/{conn.repo}</span>
                        </div>
                        <Show when={selectedProject() === conn.project}>
                          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                            <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                          </svg>
                        </Show>
                      </button>
                    )}</For>
                  </div>
                </Show>
                <div class="project-popover-footer">
                  <button
                    type="button"
                    class="quiet project-add-btn"
                    onClick={() => { if (projectMenu) projectMenu.open = false; setWizardOpen(true); }}
                  >
                    + {t("connectRepository")}
                  </button>
                </div>
              </div>
            </details>
          </Show>
        </div>

        <Show when={(auth().user || !auth().enabled) && selectedProject() && !wizardOpen()}>
          <nav class="header-tabs" aria-label={t("workspace")}>
            <button
              type="button"
              class="header-tab"
              data-active={tab() === "overview" ? "" : undefined}
              onClick={() => setTab("overview")}
            >
              {t("tabOverview")}
            </button>
            <button
              type="button"
              class="header-tab"
              data-active={tab() === "translations" ? "" : undefined}
              onClick={() => openTranslations()}
            >
              {t("tabTranslations")}
            </button>
            <button
              type="button"
              class="header-tab"
              data-active={tab() === "agents" ? "" : undefined}
              onClick={openAgentsPage}
            >
              Agents
            </button>
            <button
              type="button"
              class="header-tab"
              data-active={tab() === "models" ? "" : undefined}
              onClick={openModelsPage}
            >
              Models
            </button>
            <button
              type="button"
              class="header-tab"
              data-active={tab() === "settings" ? "" : undefined}
              onClick={() => setTab("settings")}
            >
              {t("tabSettings")}
            </button>
          </nav>
        </Show>

        <div class="chrome-tools">
          <Show when={selectedProject()}>
            <details class="tasks-menu" ref={el => { tasksMenu = el; }}>
              <summary class="tasks-trigger" aria-label={t("agentsHeading")}>
                <span class={`agent-dot ${hasRunningAgents() || inFlight() > 0 ? "running" : liveConnected() ? "completed" : ""}`} aria-hidden="true" />
                <span>{hasRunningAgents() ? `${runningJobs().length} running` : "Tasks"}</span>
              </summary>
              <div class="tasks-popover">
                <div class="tasks-popover-head">
                  <strong>{t("agentsHeading")}</strong>
                  <span class="hint">{liveConnected() ? "Live" : "Connecting…"}</span>
                </div>
                <Show
                  when={runningJobs().length > 0}
                  fallback={<p class="hint" style={{ margin: "0.4rem 0" }}>No agents currently running.</p>}
                >
                  <ul class="tasks-list">
                    <For each={runningJobs()}>{job => {
                      const jobPct = () => job.total_keys ? Math.min(100, Math.round((job.completed_keys / job.total_keys) * 100)) : 0;
                      return (
                        <li class="task-item">
                          <div class="task-item-top">
                            <span class="agent-dot running" aria-hidden="true" />
                            <strong>{job.locale_name || job.locale}</strong>
                            <span class="hint">{jobPct()}%</span>
                          </div>
                          <div class="meter">
                            <span class="seg approved" style={{ width: `${jobPct()}%` }} />
                          </div>
                          <span class="hint task-item-msg">{job.message}</span>
                          <div class="settings-locale-actions" style={{ "margin-top": "0.2rem" }}>
                            <button type="button" class="quiet" onClick={() => void inspectJob(job.id)}>Inspect</button>
                            <button type="button" class="quiet danger-btn" onClick={() => void cancelJob(job.id)}>Cancel</button>
                          </div>
                        </li>
                      );
                    }}</For>
                  </ul>
                </Show>
                <div class="project-popover-footer">
                  <button type="button" class="quiet project-add-btn" onClick={openAgentsPage}>
                    View all past agents →
                  </button>
                </div>
                <Show when={traces().length > 0}>
                  <div class="tasks-traces">
                    <span class="profile-section-label">Live API ({inFlight()} active)</span>
                    <ul class="trace-list">
                      <For each={traces().slice(0, 5)}>{tr => (
                        <li>
                          <code>{tr.method}</code>
                          <span class="trace-url" title={tr.url}>{tr.url.replace(/^\/api/, "")}</span>
                          <span class={`trace-status ${tr.status === "error" || (typeof tr.status === "number" && tr.status >= 400) ? "err" : ""}`}>
                            {tr.status === "pending" ? "…" : `${tr.status} · ${tr.ms}ms`}
                          </span>
                        </li>
                      )}</For>
                    </ul>
                  </div>
                </Show>
              </div>
            </details>
          </Show>

          <details class="profile-menu" ref={el => { profileMenu = el; }}>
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
                {auth().user ? (auth().user?.name || auth().user?.username || auth().user?.email) : (auth().enabled ? t("signInWith", { provider: auth().providerName ?? "Quickme" }) : (languages()[locale()] ?? locale()))}
              </span>
              <svg class="chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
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
              <div class="profile-lang">
                <span class="profile-section-label">{t("language")}</span>
                <div class="lang-options" role="radiogroup" aria-label={t("language")}>
                  <For each={Object.entries(languages())}>{([tag, name]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={locale() === tag ? "true" : "false"}
                      class="lang-option"
                      data-active={locale() === tag ? "" : undefined}
                      lang={tag}
                      onClick={() => { void setLocale(tag); }}
                    >
                      <span>{name}</span>
                      <Show when={locale() === tag}>
                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                          <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                      </Show>
                    </button>
                  )}</For>
                </div>
              </div>
              <Show when={auth().enabled}>
                <div class="profile-footer">
                  <Show
                    when={auth().user}
                    fallback={
                      <a class="auth-link profile-action" href="/api/auth/login">
                        {t("signInWith", { provider: auth().providerName ?? "Quickme" })}
                      </a>
                    }
                  >
                    <button type="button" class="quiet profile-action" onClick={() => { if (profileMenu) profileMenu.open = false; void signOut(); }}>{t("signOut")}</button>
                  </Show>
                </div>
              </Show>
            </div>
          </details>
        </div>
      </header>

      <main class="workspace-main" aria-busy={busy() || syncing() ? "true" : undefined}>
        <Show
          when={!wizardOpen()}
          fallback={
            <ConnectionWizard
              auth={auth()}
              token=""
              onClose={() => setWizardOpen(false)}
              onSaved={conn => {
                setWizardOpen(false);
                setNotice([["connectionSaved", { project: conn.project, repo: `${conn.owner}/${conn.repo}` }]]);
                void loadConnections(false).then(() => selectProject(conn.project, "overview"));
              }}
            />
          }
        >
          <Show
            when={auth().user || !auth().enabled}
            fallback={
              <div class="projects-empty-card">
                <img src={mark} alt="" width="48" height="48" />
                <h1>Schmäh</h1>
                <p class="lede">{t("projectsSignInHint")}</p>
                <a class="auth-link" href="/api/auth/login">
                  {t("signInWith", { provider: auth().providerName ?? "Quickme" })}
                </a>
              </div>
            }
          >
            <Show
              when={overview()}
              fallback={
                <div class="projects-empty-card">
                  <img src={mark} alt="" width="48" height="48" />
                  <h1>{t("projectsTitle")}</h1>
                  <p class="lede">{t("projectsEmpty")}</p>
                  <button type="button" class="primary" onClick={() => setWizardOpen(true)}>{t("connectRepository")}</button>
                </div>
              }
            >
              {ov => (
                <>
                  {/* OVERVIEW TAB */}
                  <Show when={tab() === "overview"}>
                    <section class="overview-page">
                      <div class="overview-head">
                        <div>
                          <div class="overview-title-row">
                            <h1>{ov().connection.project}</h1>
                            <span class="badge">{ov().connection.provider === "gitea" ? "Gitea" : "GitHub"}</span>
                          </div>
                          <p class="hint">
                            <code>{ov().connection.owner}/{ov().connection.repo}</code> · {ov().connection.branch}
                            <Show when={ov().latest}>
                              {lat => (
                                <> · {lat().sourceLocale} · {lat().translatableEntries.toLocaleString()} strings · <code title={lat().catalog}>{lat().catalog.slice(0, 10)}</code></>
                              )}
                            </Show>
                          </p>
                        </div>
                        <div class="overview-actions">
                          <button type="button" class="quiet" disabled={syncing()} onClick={() => void syncFromGit()}>
                            {syncing() ? t("syncing") : t("syncFromGit")}
                          </button>
                          <button
                            type="button"
                            class="primary"
                            disabled={busy() || hasRunningAgents() || !ov().locales.length}
                            onClick={runMaintenanceNow}
                          >
                            {t("translateRemaining")}
                          </button>
                        </div>
                      </div>

                      <Show when={runningJobs().length > 0}>
                        <section class="agents-panel">
                          <div class="section-head">
                            <h2>{t("agentsHeading")}</h2>
                            <div class="agent-row-title">
                              <span class="agent-live-badge"><span class="pulse-dot" aria-hidden="true" /> {t("agentRunning")}</span>
                              <button type="button" class="quiet" onClick={openAgentsPage}>View all agents →</button>
                            </div>
                          </div>
                          <ul class="agent-list">
                            <For each={runningJobs()}>{job => {
                              const jobPct = () => job.total_keys ? Math.min(100, Math.round((job.completed_keys / job.total_keys) * 100)) : 0;
                              return (
                                <li class="agent-row" data-status={job.status}>
                                  <div class="agent-row-head">
                                    <div class="agent-row-title">
                                      <span class="agent-dot running" aria-hidden="true" />
                                      <strong>{job.locale_name || job.locale}</strong>
                                      <code class="locale-code">{job.locale}</code>
                                    </div>
                                    <div class="agent-row-title">
                                      <span class="hint">
                                        {job.completed_keys.toLocaleString()} / {job.total_keys.toLocaleString()} ({jobPct()}%)
                                      </span>
                                      <button type="button" class="quiet" onClick={() => void inspectJob(job.id)}>Inspect</button>
                                      <button type="button" class="quiet danger-btn" onClick={() => void cancelJob(job.id)}>Cancel</button>
                                    </div>
                                  </div>
                                  <div class="meter">
                                    <span class="seg approved" style={{ width: `${jobPct()}%` }} />
                                  </div>
                                  <p class="hint agent-msg">{job.message}</p>
                                </li>
                              );
                            }}</For>
                          </ul>
                        </section>
                      </Show>

                      <Show when={!ov().latest}>
                        <div class="sync-banner">
                          <div>
                            <strong>{t("notSyncedYet")}</strong>
                            <p class="hint">{t("notSyncedHint")}</p>
                          </div>
                          <button type="button" class="primary" disabled={syncing()} onClick={() => void syncFromGit()}>
                            {syncing() ? t("syncing") : t("syncFromGit")}
                          </button>
                        </div>
                      </Show>

                      <div class="section-head">
                        <h2>{t("languagesHeading")}</h2>
                        <button
                          type="button"
                          class="primary"
                          onClick={() => {
                            setLangTag("");
                            setLangName("");
                            setLangParent("");
                            setLangInstructions("");
                            setLangGlossary("");
                            setLangFormOpen(open => !open);
                          }}
                        >
                          {langFormOpen() ? t("close") : `+ ${t("addLanguage")}`}
                        </button>
                      </div>

                      <Show when={langFormOpen()}>
                        <form class="lang-form" onSubmit={saveLanguage}>
                          <div class="preset-bar">
                            <span class="profile-section-label">{t("languagePresets")}</span>
                            <div class="preset-chips">
                              <For each={LOCALE_PRESETS}>{preset => (
                                <button type="button" class="preset-chip" onClick={() => applyPreset(preset)}>
                                  {preset.name} <code>{preset.locale}</code>
                                </button>
                              )}</For>
                            </div>
                          </div>
                          <div class="pair-fields">
                            <label>
                              {t("localeTagLabel")}
                              <input
                                value={langTag()}
                                onInput={e => setLangTag(e.currentTarget.value)}
                                placeholder="de-AT-x-wien"
                                required
                                autocomplete="off"
                                spellcheck={false}
                              />
                              <span class="hint">{t("localeTagHint")}</span>
                            </label>
                            <label>
                              {t("localeNameLabel")}
                              <input
                                value={langName()}
                                onInput={e => setLangName(e.currentTarget.value)}
                                placeholder="Wienerisch / Schmäh"
                                required
                                autocomplete="off"
                              />
                            </label>
                          </div>
                          <label>
                            {t("parentLocaleLabel")}
                            <input
                              value={langParent()}
                              onInput={e => setLangParent(e.currentTarget.value)}
                              placeholder="de-AT"
                              autocomplete="off"
                              spellcheck={false}
                            />
                          </label>
                          <label>
                            {t("dialectInstructionsLabel")}
                            <textarea
                              rows={3}
                              value={langInstructions()}
                              onInput={e => setLangInstructions(e.currentTarget.value)}
                              placeholder={t("dialectInstructionsPlaceholder")}
                            />
                          </label>
                          <label>
                            {t("glossaryLabel")}
                            <textarea
                              rows={2}
                              value={langGlossary()}
                              onInput={e => setLangGlossary(e.currentTarget.value)}
                              placeholder={"Invoice = Rechnung\nUpload = Auffelodn"}
                            />
                          </label>
                          <div class="wizard-actions">
                            <button type="button" class="quiet" onClick={() => setLangFormOpen(false)}>{t("close")}</button>
                            <button type="submit" class="primary" disabled={busy() || !langTag().trim()}>{t("saveLanguage")}</button>
                          </div>
                        </form>
                      </Show>

                      <Show
                        when={ov().locales.length > 0}
                        fallback={
                          <div class="empty-inline">
                            <p class="hint">{t("noLanguagesYet")}</p>
                          </div>
                        }
                      >
                        <ul class="locale-cards">
                          <For each={ov().locales}>{loc => {
                            const total = () => ov().latest?.translatableEntries ?? 0;
                            const translated = () => loc.approved + loc.draft;
                            const pctTranslated = () => total() ? Math.round((translated() / total()) * 100) : 0;
                            const isRunning = () => Boolean(ov().jobs?.some(j => j.locale === loc.locale && j.status === "running"));
                            return (
                              <li class="locale-card">
                                <div class="locale-card-head">
                                  <div>
                                    <div class="locale-card-title">
                                      <strong>{loc.name}</strong>
                                      <code class="locale-code">{loc.locale}</code>
                                      <Show when={isDialect(loc.locale)}>
                                        <span class="badge dialect">{t("dialectBadge")}</span>
                                      </Show>
                                      <Show when={loc.parentLocale}>
                                        <span class="hint">→ {loc.parentLocale}</span>
                                      </Show>
                                    </div>
                                    <Show when={loc.instructions}>
                                      <p class="hint locale-instructions">{loc.instructions}</p>
                                    </Show>
                                  </div>
                                  <div class="locale-card-actions">
                                    <button type="button" class="quiet" onClick={() => startEditLocale(loc)}>
                                      {t("tabSettings")}
                                    </button>
                                    <button
                                      type="button"
                                      class="quiet"
                                      disabled={!ov().latest}
                                      onClick={() => openTranslations(loc.locale)}
                                    >
                                      {t("view")}
                                    </button>
                                    <button
                                      type="button"
                                      class="primary"
                                      disabled={!ov().latest || busy() || isRunning() || loc.missing === 0}
                                      onClick={() => translateLocaleNow(loc.locale)}
                                    >
                                      {isRunning() ? t("agentRunning") : t("translateRemaining")}
                                    </button>
                                  </div>
                                </div>
                                <div class="locale-progress">
                                  <div class="meter" role="img" aria-label={`${translated()} of ${total()} translated`}>
                                    <span class="seg approved" style={{ width: pct(translated(), total()) }} />
                                  </div>
                                  <div class="locale-stats">
                                    <span><strong>{pctTranslated()}%</strong> {t("translated").toLowerCase()}</span>
                                    <span>{translated().toLocaleString()} {t("translated").toLowerCase()}</span>
                                    <span>{loc.missing.toLocaleString()} {t("missing").toLowerCase()}</span>
                                  </div>
                                </div>
                              </li>
                            );
                          }}</For>
                        </ul>
                      </Show>

                      <Show when={(ov().unusedKeys?.length ?? 0) > 0}>
                        <details class="agents-panel">
                          <summary class="section-head" style={{ cursor: "pointer" }}>
                            <h2>{t("unusedKeysHeading")} ({ov().unusedKeys?.length ?? 0})</h2>
                            <span class="hint">{t("unusedKeysHint")}</span>
                          </summary>
                          <div class="preset-chips" style={{ "margin-top": "0.65rem" }}>
                            <For each={ov().unusedKeys ?? []}>{key => (
                              <code class="locale-code">{key}</code>
                            )}</For>
                          </div>
                        </details>
                      </Show>
                    </section>
                  </Show>

                  {/* TRANSLATIONS TAB */}
                  <Show when={tab() === "translations"}>
                    <section class="translations-page">
                      <Show
                        when={ov().latest && ov().locales.length > 0 && activeLocale()}
                        fallback={
                          <div class="empty-inline">
                            <p class="hint">{!ov().latest ? t("notSyncedHint") : t("chooseLanguageHint")}</p>
                            <button type="button" class="primary" onClick={() => setTab("overview")}>{t("tabOverview")}</button>
                          </div>
                        }
                      >
                        <div class="translations-bar">
                          <div class="locale-pills" role="tablist" aria-label={t("languagesHeading")}>
                            <For each={ov().locales}>{loc => (
                              <button
                                type="button"
                                role="tab"
                                aria-selected={activeLocale() === loc.locale ? "true" : "false"}
                                class="locale-pill"
                                data-active={activeLocale() === loc.locale ? "" : undefined}
                                onClick={() => openTranslations(loc.locale)}
                              >
                                <span>{loc.name}</span>
                                <code>{loc.locale}</code>
                              </button>
                            )}</For>
                          </div>
                          <button
                            type="button"
                            class="primary"
                            onClick={() => translateLocaleNow(activeLocale())}
                            disabled={busy() || counts().missing === 0}
                          >
                            {t("translateRemaining")} ({counts().missing.toLocaleString()})
                          </button>
                        </div>

                        <Show when={!catalogLoading()} fallback={<p class="working">{t("working")}</p>}>
                          <div class="toolbar">
                            <label class="search">
                              <span class="visually-hidden">{t("search")}</span>
                              <input
                                ref={el => { searchField = el; }}
                                type="search"
                                placeholder={t("search")}
                                value={search()}
                                onInput={event => { setSearch(event.currentTarget.value); setPage(0); }}
                                onKeyDown={event => { if (event.key === "Escape" && search()) { event.preventDefault(); setSearch(""); setPage(0); } }}
                              />
                              <kbd aria-hidden="true">/</kbd>
                            </label>
                          </div>

                          <fieldset class="filters">
                            <legend class="visually-hidden">{t("showMessages")}</legend>
                            <For each={["all", "missing", "translated"] as const}>{option =>
                              <label data-option={option === "translated" ? "approved" : option}>
                                <input type="radio" name="status" value={option} checked={filter() === option} onChange={() => choose(option)} />
                                <span>{t(option)}</span>
                                <span class="count">{option === "all" ? items().length : counts()[option]}</span>
                              </label>
                            }</For>
                          </fieldset>

                          <div class="columns" aria-hidden="true">
                            <span>{t("sourceColumn", { locale: catalog()?.sourceLocale ?? "" })}</span>
                            <span>{t("translationColumn", { locale: activeLocale() })}</span>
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
                              <Row
                                item={item}
                                draft={drafts()[item.key]}
                                locale={activeLocale()}
                                sourceLocale={catalog()?.sourceLocale ?? ""}
                                busy={busy()}
                                onSave={save}
                              />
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
                      </Show>
                    </section>
                  </Show>

                  {/* AGENTS HISTORY TAB */}
                  <Show when={tab() === "agents"}>
                    <section class="overview-page">
                      <div class="overview-head">
                        <div>
                          <h1>{t("agentsHeading")}</h1>
                          <p class="hint">All running and past translation agents for <code>{ov().connection.project}</code>.</p>
                        </div>
                        <div class="overview-actions">
                          <button type="button" class="quiet" onClick={openModelsPage}>Configure model</button>
                          <button type="button" class="quiet" onClick={() => void loadAllJobs(ov().connection.project)}>Refresh</button>
                        </div>
                      </div>
                      <Show
                        when={allJobs().length > 0}
                        fallback={<div class="empty-inline"><p class="hint">No translation agents have run for this project yet.</p></div>}
                      >
                        <ul class="agent-list">
                          <For each={allJobs()}>{job => {
                            const jobPct = () => job.total_keys ? Math.min(100, Math.round((job.completed_keys / job.total_keys) * 100)) : 0;
                            return (
                              <li class="agent-row" data-status={job.status}>
                                <div class="agent-row-head">
                                  <div class="agent-row-title">
                                    <span class={`agent-dot ${job.status}`} aria-hidden="true" />
                                    <strong>{job.locale_name || job.locale}</strong>
                                    <code class="locale-code">{job.locale}</code>
                                    <span class="badge">{job.status}</span>
                                    <span class="hint">{new Date(job.started_at).toLocaleString()}</span>
                                  </div>
                                  <div class="agent-row-title">
                                    <span class="hint">{job.completed_keys.toLocaleString()} / {job.total_keys.toLocaleString()} ({jobPct()}%)</span>
                                    <button type="button" class="quiet" onClick={() => void inspectJob(job.id)}>Inspect</button>
                                    <Show when={job.status === "running"}>
                                      <button type="button" class="quiet danger-btn" onClick={() => void cancelJob(job.id)}>Cancel</button>
                                    </Show>
                                  </div>
                                </div>
                                <div class="meter">
                                  <span class="seg approved" style={{ width: `${jobPct()}%` }} />
                                </div>
                                <p class="hint agent-msg">{job.message}</p>
                              </li>
                            );
                          }}</For>
                        </ul>
                      </Show>
                    </section>
                  </Show>

                  {/* MODELS TAB */}
                  <Show when={tab() === "models"}>
                    <section class="settings-page">
                      <div class="overview-head">
                        <div>
                          <h1>Agent Model</h1>
                          <p class="hint">Choose which model translation agents use via CLIProxyAPI.</p>
                        </div>
                        <button type="button" class="quiet" disabled={aiLoading()} onClick={() => void loadAiConfig()}>
                          {aiLoading() ? "Loading…" : "Refresh models"}
                        </button>
                      </div>

                      <Show when={aiConfig()} fallback={<p class="working">{t("working")}</p>}>
                        {cfg => (
                          <div class="settings-card">
                            <div class="overview-head">
                              <div>
                                <h2>Active model</h2>
                                <p class="hint">
                                  <Show when={cfg().configured} fallback="CLIProxyAPI is not configured on this server.">
                                    Currently using <code>{cfg().model || "(unset)"}</code>
                                    <Show when={cfg().defaultModel && cfg().isCustom}>
                                      {" "}· Default: <code>{cfg().defaultModel}</code>
                                    </Show>
                                  </Show>
                                </p>
                              </div>
                            </div>

                            <form
                              class="wizard-body"
                              onSubmit={e => {
                                e.preventDefault();
                                saveAiModel(aiModelInput());
                              }}
                            >
                              <label>
                                Model ID
                                <input
                                  value={aiModelInput()}
                                  onInput={e => setAiModelInput(e.currentTarget.value)}
                                  placeholder={cfg().defaultModel || "e.g. gemini-2.5-flash"}
                                  autocomplete="off"
                                  spellcheck={false}
                                />
                              </label>
                              <div class="overview-actions">
                                <button type="submit" class="primary" disabled={busy() || !aiModelInput().trim()}>
                                  Save model
                                </button>
                                <Show when={cfg().isCustom && cfg().defaultModel}>
                                  <button type="button" class="quiet" disabled={busy()} onClick={() => saveAiModel("")}>
                                    Reset to default ({cfg().defaultModel})
                                  </button>
                                </Show>
                              </div>
                            </form>

                            <Show when={cfg().models.length > 0}>
                              <div class="wizard-body">
                                <label>
                                  Available models ({cfg().models.length})
                                  <input
                                    type="search"
                                    value={aiModelSearch()}
                                    onInput={e => setAiModelSearch(e.currentTarget.value)}
                                    placeholder="Filter models…"
                                  />
                                </label>
                                <ul class="model-list">
                                  <For each={filteredAiModels()}>{modelId => (
                                    <li>
                                      <button
                                        type="button"
                                        class="model-option"
                                        data-active={cfg().model === modelId ? "" : undefined}
                                        onClick={() => {
                                          setAiModelInput(modelId);
                                          saveAiModel(modelId);
                                        }}
                                      >
                                        <code>{modelId}</code>
                                        <Show when={cfg().model === modelId}>
                                          <span class="badge linked">Active</span>
                                        </Show>
                                      </button>
                                    </li>
                                  )}</For>
                                </ul>
                              </div>
                            </Show>
                          </div>
                        )}
                      </Show>
                    </section>
                  </Show>

                  {/* SETTINGS TAB */}
                  <Show when={tab() === "settings"}>
                    <section class="settings-page">
                      <form class="settings-card" onSubmit={saveSettings}>
                        <h2>{t("settingsRepoTitle")}</h2>
                        <p class="hint">
                          <strong>{ov().connection.provider === "gitea" ? "Gitea" : "GitHub"}</strong> · <code>{ov().connection.owner}/{ov().connection.repo}</code> ({ov().connection.host})
                        </p>
                        <div class="pair-fields">
                          <label>
                            {t("gitBranch")}
                            <input value={editBranch()} onInput={e => setEditBranch(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
                          </label>
                          <label>
                            {t("channel")}
                            <input value={editChannel()} onInput={e => setEditChannel(e.currentTarget.value)} required autocomplete="off" spellcheck={false} />
                          </label>
                        </div>
                        <label>
                          {t("catalogPathOptional")}
                          <input
                            value={editCatalogPath()}
                            onInput={e => setEditCatalogPath(e.currentTarget.value)}
                            placeholder="src/i18n/en/index.ts"
                            autocomplete="off"
                            spellcheck={false}
                          />
                        </label>
                        <div class="wizard-actions">
                          <button type="submit" class="primary" disabled={busy()}>{t("settingsSave")}</button>
                        </div>
                      </form>

                      <div class="settings-card">
                        <h2>{t("languagesHeading")}</h2>
                        <Show
                          when={ov().locales.length > 0}
                          fallback={<p class="hint">{t("noLanguagesYet")}</p>}
                        >
                          <ul class="settings-locale-list">
                            <For each={ov().locales}>{loc => (
                              <li>
                                <div>
                                  <strong>{loc.name}</strong> <code>{loc.locale}</code>
                                  <Show when={loc.parentLocale}><span class="hint"> → {loc.parentLocale}</span></Show>
                                </div>
                                <div class="settings-locale-actions">
                                  <button type="button" class="quiet" onClick={() => { setTab("overview"); startEditLocale(loc); }}>Edit</button>
                                  <button type="button" class="quiet" onClick={() => removeLanguage(loc.locale)}>{t("removeLanguage")}</button>
                                </div>
                              </li>
                            )}</For>
                          </ul>
                        </Show>
                      </div>

                      <form class="settings-card" onSubmit={saveMaintenance}>
                        <h2>{t("maintenanceTitle")}</h2>
                        <p class="hint">{t("maintenanceSubtitle")}</p>
                        <label class="toggle-row">
                          <input type="checkbox" checked={autoSync()} onChange={e => setAutoSync(e.currentTarget.checked)} />
                          <span>{t("maintenanceEnable")}</span>
                        </label>
                        <div class="preset-bar">
                          <span class="profile-section-label">{t("maintenanceSchedule")}</span>
                          <div class="preset-chips" role="radiogroup" aria-label={t("maintenanceSchedule")}>
                            <For each={[
                              { mins: 60, label: "Hourly" },
                              { mins: 360, label: "Every 6 hours" },
                              { mins: 720, label: "Every 12 hours" },
                              { mins: 1440, label: "Daily" },
                              { mins: 10080, label: "Weekly" },
                            ]}>{opt => (
                              <button
                                type="button"
                                role="radio"
                                aria-checked={autoInterval() === opt.mins ? "true" : "false"}
                                class="locale-pill"
                                data-active={autoInterval() === opt.mins ? "" : undefined}
                                onClick={() => setAutoInterval(opt.mins)}
                              >
                                {opt.label}
                              </button>
                            )}</For>
                          </div>
                        </div>
                        <label class="toggle-row">
                          <input type="checkbox" checked={autoTranslate()} onChange={e => setAutoTranslate(e.currentTarget.checked)} />
                          <span>{t("maintenanceAutoTranslate")}</span>
                        </label>
                        <Show when={ov().connection.last_maintenance_summary}>
                          <p class="hint">
                            <strong>Last run ({ov().connection.last_maintenance_status ?? "ok"}):</strong> {ov().connection.last_maintenance_summary}
                          </p>
                        </Show>
                        <div class="wizard-actions">
                          <button type="button" class="quiet" disabled={busy()} onClick={runMaintenanceNow}>{t("maintenanceRunNow")}</button>
                          <button type="submit" class="primary" disabled={busy()}>{t("maintenanceSave")}</button>
                        </div>
                      </form>

                      <div class="settings-card">
                        <h2>{t("cleanupTitle")} ({ov().unusedKeys?.length ?? 0})</h2>
                        <p class="hint">{t("cleanupHint")}</p>
                        <div class="wizard-actions">
                          <button
                            type="button"
                            class="quiet"
                            disabled={busy() || (ov().unusedKeys?.length ?? 0) === 0}
                            onClick={cleanupUnusedKeys}
                          >
                            {t("cleanupButton")}
                          </button>
                        </div>
                      </div>

                      <div class="settings-card danger-card">
                        <h2>{t("dangerZone")}</h2>
                        <p class="hint">{t("disconnectHint")}</p>
                        <div class="wizard-actions">
                          <button type="button" class="quiet danger-btn" disabled={busy()} onClick={disconnectProject}>
                            {t("disconnectProject")}
                          </button>
                        </div>
                      </div>
                    </section>
                  </Show>
                </>
              )}
            </Show>
          </Show>
        </Show>
      </main>

      <Show when={inspectedJob()}>{job => {
        const pctDone = () => job().total_keys ? Math.min(100, Math.round((job().completed_keys / job().total_keys) * 100)) : 0;
        return (
          <div class="inspector-backdrop" onClick={e => { if (e.target === e.currentTarget) setInspectedJob(undefined); }}>
            <aside class="inspector-drawer" role="dialog" aria-label="Agent inspector">
              <div class="inspector-head">
                <div>
                  <div class="agent-row-title">
                    <span class={`agent-dot ${job().status}`} aria-hidden="true" />
                    <h2>{job().locale_name || job().locale}</h2>
                    <code class="locale-code">{job().locale}</code>
                  </div>
                  <p class="hint">{job().message}</p>
                </div>
                <div class="agent-row-title">
                  <Show when={job().status === "running"}>
                    <button type="button" class="quiet danger-btn" onClick={() => void cancelJob(job().id)}>Cancel</button>
                  </Show>
                  <button type="button" class="quiet" onClick={() => setInspectedJob(undefined)}>{t("close")}</button>
                </div>
              </div>
              <div class="inspector-stats">
                <div><span class="hint">Progress</span><strong>{job().completed_keys.toLocaleString()} / {job().total_keys.toLocaleString()} ({pctDone()}%)</strong></div>
                <div><span class="hint">Chunks</span><strong>{job().current_chunk} / {job().total_chunks}</strong></div>
                <div><span class="hint">Failed</span><strong>{job().failed_keys.toLocaleString()}</strong></div>
              </div>
              <div class="meter">
                <span class="seg approved" style={{ width: `${pctDone()}%` }} />
              </div>
              <div class="inspector-logs">
                <span class="profile-section-label">Agent log</span>
                <ul class="log-list">
                  <For each={job().logs ?? []} fallback={<li class="hint">Waiting for events…</li>}>{entry => (
                    <li data-level={entry.level}>
                      <code class="log-ts">{entry.ts.slice(11, 19)}</code>
                      <span>{entry.msg}</span>
                    </li>
                  )}</For>
                </ul>
              </div>
            </aside>
          </div>
        );
      }}</Show>

      <div class="toast-stack" aria-live="polite" aria-atomic="false">
        <For each={toasts()}>{item => (
          <div class="toast" data-kind={item.kind} role={item.kind === "error" ? "alert" : "status"}>
            <span>{item.text}</span>
            <button type="button" class="toast-close" aria-label={t("close")} onClick={() => dismissToast(item.id)}>×</button>
          </div>
        )}</For>
      </div>
    </div>
  );
}
