import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { Catalog } from "../packages/client/src/protocol";

type Draft = { key: string; value: string; reviewed: boolean };
type Workspace = { project: string; channel: string; catalog: string; locale: string; token: string };
type ImportResult = { catalog: string; entries: number };
const pageSize = 20;
const writes = { ownedWrite: true };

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

export function App() {
  const [health, setHealth] = createSignal("Checking connection…", writes);
  const [workspace, setWorkspace] = createSignal<Workspace | undefined>(undefined, writes);
  const [catalogId, setCatalogId] = createSignal("", writes);
  const [catalog, setCatalog] = createSignal<Catalog | undefined>(undefined, writes);
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({}, writes);
  const [search, setSearch] = createSignal("", writes);
  const [page, setPage] = createSignal(0, writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [notice, setNotice] = createSignal("", writes);
  const [error, setError] = createSignal("", writes);
  let running = false;
  onSettled(() => {
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal }).then(
      response => setHealth(response.ok ? "PostgreSQL connected" : "PostgreSQL unavailable"),
      () => { if (!controller.signal.aborted) setHealth("Server unavailable"); },
    );
    return () => controller.abort();
  });

  async function work(task: () => Promise<void>) {
    if (running) return;
    running = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Request failed"); }
    finally { running = false; setBusy(false); }
  }

  async function refresh(ws: Workspace) {
    const result = await request<{ drafts: Draft[] }>(`${base(ws)}/drafts/${encodeURIComponent(ws.locale)}`, ws.token);
    setDrafts(Object.fromEntries(result.drafts.map(draft => [draft.key, draft])));
  }

  function connect(event: SubmitEvent) {
    event.preventDefault();
    const input = new FormData(event.currentTarget as HTMLFormElement);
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
      setPage(0);
      setNotice(`Opened ${ws.project} · ${ws.locale}`);
    });
  }

  const filtered = createMemo(() => {
    const query = search().toLowerCase().trim();
    return Object.entries(catalog()?.entries ?? {}).flatMap(([key, entry]) =>
      entry.kind !== "local" && (!query || key.toLowerCase().includes(query) || entry.source.toLowerCase().includes(query))
        ? [{ key, source: entry.source }] : [],
    );
  });
  const visible = createMemo(() => filtered().slice(page() * pageSize, (page() + 1) * pageSize));
  const reviewedCount = createMemo(() => Object.values(drafts()).filter(draft => draft.reviewed).length);
  const draftCandidates = () => visible().filter(entry => !Object.hasOwn(drafts(), entry.key)).map(entry => entry.key);

  function save(key: string, event: SubmitEvent) {
    event.preventDefault();
    const ws = workspace();
    if (!ws) return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
    void work(async () => {
      const reviewed = (event.submitter as HTMLButtonElement | null)?.value === "review";
      await request(`${base(ws)}/drafts/${encodeURIComponent(ws.locale)}`, ws.token, "PUT",
        { messages: { [key]: form.get("translation") }, reviewed });
      await refresh(ws);
      setNotice(reviewed ? "Translation approved." : "Draft saved.");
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
      setNotice(`Saved ${result.saved.length} drafts (${result.reused} reused). ${result.rejected.length ? `${result.rejected.length} still need a translation.` : ""}`);
      if (result.error) setError(result.error);
    });
  }

  function publish() {
    const ws = workspace();
    if (!ws) return;
    void work(async () => {
      const result = await request<{ published: number }>(`${base(ws)}/publish/${encodeURIComponent(ws.locale)}`, ws.token,
        "POST", { channel: ws.channel });
      setNotice(`Published ${result.published} reviewed translations to ${ws.channel}.`);
    });
  }

  return (
    <main>
      <header>Schmaeh <span aria-live="polite">{health()}</span></header>
      <section class="intro">
        <p class="eyebrow">Translation workspace</p>
        <h1>Translations from Git to your app.</h1>
        <p>Open a source catalog, review translations, and publish them for your application.</p>
      </section>
      <form class="connect" onSubmit={connect}>
        <label>Project<input name="project" value="heller" required /></label>
        <label>Target locale<input name="locale" value="de-AT" required /></label>
        <label>Channel<input name="channel" value="stable" required /></label>
        <label>Admin token<input name="token" type="password" autocomplete="off" required /></label>
        <label>Catalog digest<input name="catalog" placeholder="Existing catalog" value={catalogId()} /></label>
        <label>Or import a catalog<input name="file" type="file" accept=".json,application/json" /></label>
        <button type="submit" disabled={busy()}>Open workspace</button>
      </form>
      <div class="feedback" aria-live="polite">
        <Show when={busy()}><p>Working…</p></Show>
        <Show when={notice()}><p>{notice()}</p></Show>
        <Show when={error()}><p class="error">{error()}</p></Show>
      </div>
      <Show when={workspace()}>
        <section class="catalog" aria-label="Translation catalog">
          <div class="toolbar">
            <label>Search messages<input type="search" value={search()} onInput={event => { setSearch(event.currentTarget.value); setPage(0); }} /></label>
            <button type="button" onClick={generate} disabled={busy() || !draftCandidates().length}>Draft this page with AI</button>
            <button type="button" onClick={publish} disabled={busy() || !reviewedCount()}>Publish {reviewedCount()} approved</button>
          </div>
          <div class="page">
            <p>{filtered().length ? `${page() * pageSize + 1}–${Math.min((page() + 1) * pageSize, filtered().length)} of ${filtered().length}` : "No matching messages"}</p>
            <button type="button" disabled={!page()} onClick={() => setPage(page() - 1)}>Previous</button>
            <button type="button" disabled={(page() + 1) * pageSize >= filtered().length} onClick={() => setPage(page() + 1)}>Next</button>
          </div>
          <For each={visible()}>{entry =>
            <form class="message" onSubmit={event => save(entry.key, event)}>
              <div>
                <code>{entry.key}</code>
                <p>{entry.source}</p>
              </div>
              <label>Translation <span>{drafts()[entry.key]?.reviewed ? "Approved" : drafts()[entry.key] ? "Draft" : "Missing"}</span>
                <textarea name="translation" value={drafts()[entry.key]?.value ?? ""} required rows={2} />
              </label>
              <div class="actions">
                <button type="submit" value="draft" disabled={busy()}>Save draft</button>
                <button type="submit" value="review" disabled={busy()}>Approve</button>
              </div>
            </form>
          }</For>
        </section>
      </Show>
    </main>
  );
}
