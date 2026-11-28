import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Catalog, Entry } from "../packages/client/src/protocol";
import { compatible, placeholders, wellFormed } from "../packages/client/src/protocol";
import mark from "./assets/mark.svg";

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
  const response = await fetch(url, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
  return result;
}

function base({ project, catalog }: Workspace) {
  return `/api/projects/${encodeURIComponent(project)}/catalogs/${encodeURIComponent(catalog)}`;
}

function stateOf(draft: Draft | undefined): State {
  return draft?.reviewed ? "approved" : draft ? "draft" : "missing";
}

const stateLabel: Record<State, string> = { missing: "Missing", draft: "Draft", approved: "Approved" };

/** Mirrors the server's placeholder rules so a reviewer sees a rejection before saving. */
function problemWith(item: Item, value: string): string {
  if (!value) return "";
  if (!wellFormed(value)) return "Remove the broken character from this translation.";
  if (compatible(item, value)) return "";
  if (item.kind === "icu") {
    const names = item.args.map(arg => arg.name).join(", ");
    return `Use a valid ICU pattern and keep the source's choices${names ? ` and arguments (${names})` : ""}.`;
  }
  const expected = item.kind === "template" ? placeholders(item.source) : [];
  const found = placeholders(value);
  const missing = expected.filter(name => !found.includes(name));
  const extra = found.filter(name => !expected.includes(name));
  if (missing.length) return `Keep ${missing.map(name => `{{${name}}}`).join(", ")} from the source.`;
  if (extra.length) return `Remove ${extra.map(name => `{{${name}}}`).join(", ")}; the source has no such placeholder.`;
  return "Use double braces only for placeholders that appear in the source.";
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
            <Show when={props.item.kind === "icu"}><span class="message-format">ICU function</span></Show>
          </div>
          <span class="state">
            <span class="pip" aria-hidden="true" />
            {stateLabel[state()]}
            <Show when={dirty()}><span class="unsaved">, unsaved changes</span></Show>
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
              aria-label={`Translation of ${props.item.key} into ${props.locale}`}
              aria-describedby={`${id()}-source${problem() ? ` ${id()}-problem` : ""}`}
              aria-invalid={problem() ? "true" : undefined}
              placeholder={state() === "missing" ? "Write the translation" : undefined}
              value={value()}
              onInput={event => setEdited(event.currentTarget.value)}
              onKeyDown={keys}
            />
            <Show when={problem()}><p class="problem" id={`${id()}-problem`}>{problem()}</p></Show>
          </div>
        </div>
        <div class="row-actions">
          <button type="submit" class="quiet" value="draft" disabled={props.busy || !value() || !!problem()}>Save draft</button>
          <button type="submit" class="approve" value="review" disabled={props.busy || !value() || !!problem()}>Approve</button>
        </div>
      </form>
    </li>
  );
}

export function App() {
  const [health, setHealth] = createSignal("Checking connection…", writes);
  const [healthy, setHealthy] = createSignal<boolean | undefined>(undefined, writes);
  const [workspace, setWorkspace] = createSignal<Workspace | undefined>(undefined, writes);
  const [catalogId, setCatalogId] = createSignal("", writes);
  const [catalog, setCatalog] = createSignal<Catalog | undefined>(undefined, writes);
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({}, writes);
  const [search, setSearch] = createSignal("", writes);
  const [filter, setFilter] = createSignal<Filter>("all", writes);
  const [page, setPage] = createSignal(0, writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [notice, setNotice] = createSignal("", writes);
  const [error, setError] = createSignal("", writes);
  let running = false;
  let searchField: HTMLInputElement | undefined;

  onSettled(() => {
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal }).then(
      response => { setHealthy(response.ok); setHealth(response.ok ? "PostgreSQL connected" : "PostgreSQL unavailable"); },
      () => { if (!controller.signal.aborted) { setHealthy(false); setHealth("Server unavailable"); } },
    );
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
    setNotice("");
    try { await task(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); return false; }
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
      token: String(input.get("token")),
    };
    const file = input.get("file");
    void work(async () => {
      if (file instanceof File && file.size) {
        const imported = await request<ImportResult>(`/api/projects/${encodeURIComponent(ws.project)}/catalogs`, ws.token, "POST", JSON.parse(await file.text()));
        ws.catalog = imported.catalog;
        setCatalogId(ws.catalog);
      }
      if (!ws.catalog) throw new Error("Choose a catalog file or enter a catalog digest.");
      const source = await request<Catalog>(base(ws), ws.token);
      await refresh(ws);
      setWorkspace(ws);
      setCatalog(source);
      setSearch("");
      setFilter("all");
      setPage(0);
      setNotice(`Opened ${ws.project} for ${ws.locale}.`);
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
      setNotice(reviewed ? `Approved ${key}.` : `Saved draft for ${key}.`);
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
      const rest = result.rejected.length ? ` ${result.rejected.length} still need a translation.` : "";
      setNotice(`Saved ${result.saved.length} AI drafts, ${result.reused} reused from earlier reviews. Review them before approving.${rest}`);
      if (result.error) setError(result.error);
    });
  }

  function publish() {
    const ws = workspace();
    if (!ws) return;
    void work(async () => {
      const result = await request<{ published: number }>(`${base(ws)}/publish/${encodeURIComponent(ws.locale)}`, ws.token,
        "POST", { channel: ws.channel });
      setNotice(`Published ${result.published} approved translations to ${ws.channel}.`);
    });
  }

  function choose(next: Filter) {
    setFilter(next);
    setPage(0);
  }

  const connectForm = () => (
    <form class="connect" onSubmit={connect}>
      <label>Project<input name="project" value={workspace()?.project ?? "heller"} required autocomplete="off" spellcheck={false} /></label>
      <div class="pair-fields">
        <label>Target locale<input name="locale" value={workspace()?.locale ?? "de-AT"} required autocomplete="off" spellcheck={false} /></label>
        <label>Channel<input name="channel" value={workspace()?.channel ?? "stable"} required autocomplete="off" spellcheck={false} /></label>
      </div>
      <label>Admin token<input name="token" type="password" value={workspace()?.token ?? ""} autocomplete="off" required /></label>
      <fieldset class="source-choice">
        <legend>Catalog</legend>
        <label>Import a catalog file<input name="file" type="file" accept=".json,application/json" /></label>
        <label>Or open an imported catalog by digest
          <input name="catalog" class="mono" placeholder="64-character digest" value={catalogId()} autocomplete="off" spellcheck={false} />
        </label>
      </fieldset>
      <button type="submit" class="primary" disabled={busy()}>Open workspace</button>
    </form>
  );

  return (
    <div class="app">
      <header class="chrome">
        <a class="brand" href="/">
          <img src={mark} alt="" width="28" height="28" />
          <span>Schmäh</span>
        </a>
        <p class="health" data-ok={healthy() === undefined ? undefined : String(healthy())} aria-live="polite">
          <span class="pip" aria-hidden="true" />{health()}
        </p>
      </header>

      <div class="shell" data-open={workspace() ? "" : undefined}>
        <aside class="rail" aria-label="Workspace">
          <Show when={workspace()} fallback={
            <section class="setup">
              <h1>Open a catalog</h1>
              <p class="lede">Import the catalog extracted from your Git repository, or reopen one you imported before.</p>
              {connectForm()}
            </section>
          }>{ws =>
            <>
              <section class="context">
                <h1>{ws().project}</h1>
                <p class="direction">
                  <span lang={catalog()?.sourceLocale}>{catalog()?.sourceLocale}</span>
                  <span class="arrow" aria-hidden="true">→</span><span class="visually-hidden">to</span>
                  <span lang={ws().locale}>{ws().locale}</span>
                </p>
                <dl>
                  <div><dt>Channel</dt><dd>{ws().channel}</dd></div>
                  <div><dt>Catalog</dt><dd><code title={ws().catalog}>{ws().catalog.slice(0, 12)}</code></dd></div>
                </dl>
              </section>

              <section class="progress" aria-label="Review progress">
                <div class="meter" role="img"
                  aria-label={`${counts().approved} approved, ${counts().draft} drafts, ${counts().missing} missing of ${items().length}`}>
                  <span class="seg approved" style={{ width: share(counts().approved) }} />
                  <span class="seg draft" style={{ width: share(counts().draft) }} />
                </div>
                <p><strong>{counts().approved}</strong> of {items().length} approved</p>
                <Show when={unbound()}><p class="hint">{unbound()} functions need a source definition before review.</p></Show>
              </section>

              <section class="publish">
                <button type="button" class="publish-button" onClick={publish} disabled={busy() || !reviewedCount()}>
                  Publish {reviewedCount()} approved to {ws().channel}
                </button>
                <p class="hint">Only approved translations go live. Drafts stay here until someone approves them.</p>
              </section>

              <details class="switch">
                <summary>Change workspace</summary>
                {connectForm()}
              </details>
            </>
          }</Show>
          <div class="feedback" aria-live="polite">
            <Show when={busy()}><p class="working">Working…</p></Show>
            <Show when={notice()}><p class="notice">{notice()}</p></Show>
            <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
          </div>
        </aside>

        <main class="stage" aria-busy={busy() ? "true" : undefined}>
          <Show when={workspace()} fallback={
            <section class="welcome">
              <img src={mark} alt="" width="96" height="96" />
              <h2>Review translations side by side, then publish them to your app.</h2>
              <ol class="flow">
                <li><strong>Import</strong> a catalog extracted from a Git commit.</li>
                <li><strong>Translate</strong> by hand, or draft missing messages with AI.</li>
                <li><strong>Approve</strong> each message, then publish to a channel.</li>
              </ol>
            </section>
          }>
            <div class="toolbar">
              <label class="search">
                <span class="visually-hidden">Search keys and source text</span>
                <input ref={el => { searchField = el; }} type="search" placeholder="Search keys and source text" value={search()}
                  onInput={event => { setSearch(event.currentTarget.value); setPage(0); }}
                  onKeyDown={event => { if (event.key === "Escape" && search()) { event.preventDefault(); setSearch(""); setPage(0); } }} />
                <kbd aria-hidden="true">/</kbd>
              </label>
              <button type="button" class="quiet" onClick={generate} disabled={busy() || !draftCandidates().length}>
                {draftCandidates().length ? `Draft ${draftCandidates().length} missing with AI` : "Nothing missing on this page"}
              </button>
            </div>

            <fieldset class="filters">
              <legend class="visually-hidden">Show messages</legend>
              <For each={["all", "missing", "draft", "approved"] as const}>{option =>
                <label data-option={option}>
                  <input type="radio" name="status" value={option} checked={filter() === option} onChange={() => choose(option)} />
                  <span>{option === "all" ? "All" : stateLabel[option]}</span>
                  <span class="count">{option === "all" ? items().length : counts()[option]}</span>
                </label>
              }</For>
            </fieldset>

            <div class="columns" aria-hidden="true">
              <span>Source, {catalog()?.sourceLocale}</span>
              <span>Translation, {workspace()?.locale}</span>
            </div>

            <ul class="rows" aria-label="Messages">
              <For each={visible()} fallback={
                <li class="empty">
                  <Show when={search() || filter() !== "all"} fallback={<p>This catalog has no translatable messages.</p>}>
                    <p>No messages match.</p>
                    <button type="button" class="quiet" onClick={() => { setSearch(""); choose("all"); }}>Show all messages</button>
                  </Show>
                </li>
              }>{item =>
                <Row item={item} draft={drafts()[item.key]} locale={workspace()?.locale ?? ""}
                  sourceLocale={catalog()?.sourceLocale ?? ""} busy={busy()} onSave={save} />
              }</For>
            </ul>

            <nav class="pager" aria-label="Pages">
              <p>{filtered().length
                ? `${page() * pageSize + 1}–${Math.min((page() + 1) * pageSize, filtered().length)} of ${filtered().length}`
                : "No messages"}</p>
              <button type="button" class="quiet" disabled={!page()} onClick={() => { setPage(page() - 1); scrollTo({ top: 0 }); }}>Previous</button>
              <span class="page-of">Page {page() + 1} of {pages()}</span>
              <button type="button" class="quiet" disabled={(page() + 1) * pageSize >= filtered().length} onClick={() => { setPage(page() + 1); scrollTo({ top: 0 }); }}>Next</button>
            </nav>

            <p class="keys">
              In a translation, <kbd>{mod}</kbd><kbd>Enter</kbd> approves and moves to the next message. <kbd>{mod}</kbd><kbd>S</kbd> saves a draft.
            </p>
          </Show>
        </main>
      </div>
    </div>
  );
}
