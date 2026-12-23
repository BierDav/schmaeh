/** What is set once for an app: where its texts come from, when to look again, and how to let go of it. */
import { createSignal, onSettled, Show } from "solid-js";
import { loadWorkspace, refreshWorkspace } from "../data";
import { t, tx } from "../i18n";
import { callAction, pushToast } from "../live";
import { go, projectUrl } from "../router";
import { sayError } from "../text-actions";
import { Choice, Dialog, Failed, projectName, Sign, tn, Waiting, when } from "../ui";

const writes = { ownedWrite: true };
type Connection = {
  provider: "gitea" | "github"; host: string; owner: string; repo: string; branch: string; catalog_path: string; default_channel: string; default_locale: string; linked_username: string | null;
  auto_sync_enabled: boolean; auto_sync_interval_minutes: number; auto_translate_enabled: boolean; synced_at: string | null;
};
const intervals: [number, string][] = [[60, "everyHour"], [360, "everySixHours"], [1440, "everyDay"], [10080, "everyWeek"]];

export function SettingsPage(props: { project: string }) {
  const [conn, setConn] = createSignal<Connection | undefined>(undefined, writes);
  const [unused, setUnused] = createSignal<string[]>([], writes);
  const [error, setError] = createSignal("", writes);
  const [form, setForm] = createSignal({ owner: "", repo: "", branch: "", file: "", channel: "" }, writes);
  const [asking, setAsking] = createSignal<"" | "cleanup" | "disconnect">("", writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [editing, setEditing] = createSignal(false, writes);

  async function load() {
    setError("");
    try {
      const data: { connection: Connection; unusedKeys?: string[] } = await callAction("projects.overview", { project: props.project });
      setConn(data.connection);
      setUnused(data.unusedKeys ?? []);
      setForm({ owner: data.connection.owner, repo: data.connection.repo, branch: data.connection.branch, file: data.connection.catalog_path ?? "", channel: data.connection.default_channel });
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("unexpectedError")); }
  }
  onSettled(() => { void load(); });
  const work = async (task: () => Promise<unknown>) => { if (busy()) return; setBusy(true); try { await task(); } catch (cause) { sayError(cause); } finally { setBusy(false); } };

  const field = (name: keyof ReturnType<typeof form>, value: string) => setForm(now => ({ ...now, [name]: value }));
  const changed = () => { const now = form(), was = conn()!; return now.owner !== was.owner || now.repo !== was.repo || now.branch !== was.branch || now.file !== (was.catalog_path ?? "") || now.channel !== was.default_channel; };
  const schedule = (change: { autoSyncEnabled?: boolean; autoSyncIntervalMinutes?: number; autoTranslateEnabled?: boolean }) => work(async () => {
    await callAction("maintenance.schedule", { project: props.project, ...change });
    await load();
    refreshWorkspace();
    pushToast(t("settingsSaved"), "success");
  });

  const often = () => {
    const minutes = String(conn()!.auto_sync_interval_minutes);
    const options: [string, string][] = [...intervals.map(([amount, key]): [string, string] => [String(amount), t(key as "everyDay")]), ["", t("onlyWhenAsked")]];
    if (!options.some(([value]) => value === minutes)) options.unshift([minutes, t("everyMinutes", { minutes })]);
    return <Choice label={t("scheduleEvery")} value={conn()!.auto_sync_enabled ? minutes : ""} options={options} disabled={busy()} onChoose={value => void schedule(value ? { autoSyncEnabled: true, autoSyncIntervalMinutes: Number(value) } : { autoSyncEnabled: false })} />;
  };
  const missing = () => (
    <Choice
      label={t("scheduleMissing")} value={conn()!.auto_translate_enabled ? "ai" : "you"} options={[["ai", t("missingToAi")], ["you", t("missingToYou")]]} disabled={busy()}
      onChoose={value => void schedule({ autoTranslateEnabled: value === "ai" })}
    />
  );

  async function disconnect() {
    const was = conn()!, project = props.project;
    setAsking("");
    await work(async () => {
      await callAction("projects.disconnect", { project });
      await loadWorkspace();
      go("/");
      pushToast(t("disconnected", { project: projectName(project) }), "success", {
        label: t("undo"),
        run: () => void (async () => {
          try {
            await callAction("projects.connect", { project, provider: was.provider, host: was.host, owner: was.owner, repo: was.repo, branch: was.branch, catalogPath: was.catalog_path, defaultChannel: was.default_channel, defaultLocale: was.default_locale, linkedUsername: was.linked_username ?? undefined });
            await callAction("maintenance.schedule", { project, autoSyncEnabled: was.auto_sync_enabled, autoSyncIntervalMinutes: was.auto_sync_interval_minutes, autoTranslateEnabled: was.auto_translate_enabled });
            await loadWorkspace();
            go(projectUrl(project));
            pushToast(t("reconnected", { project: projectName(project) }), "success");
          } catch (cause) { sayError(cause); }
        })(),
      });
    });
  }
  const cleanup = () => { setAsking(""); return work(async () => {
    const { removedKeys }: { removedKeys: number } = await callAction("projects.cleanup", { project: props.project });
    await load();
    pushToast(tn("cleanedUp", removedKeys), "success");
  }); };

  return (
    <div class="page narrow">
      <header class="place"><div class="place-name"><Sign project={props.project} link /><h1>{t("settings")}</h1></div></header>
      <Show when={conn()} fallback={<Show when={error()} fallback={<Waiting />}><Failed what={error()} retry={() => void load()} /></Show>}>
        {current => (
          <>
            <section class="setting">
              <h2>{t("scheduleTitle")}</h2>
              <p class="sentence">
                {current().auto_sync_enabled
                  ? tx("scheduleSentence", { often: often(), missing: missing() })
                  : tx("scheduleNever", { often: often() })}
              </p>
              <p class="hint">
                {t("scheduleText")} {!current().auto_sync_enabled ? "" : current().auto_translate_enabled ? t("scheduleLive") : t("scheduleCould")} <Show when={current().synced_at}>{t("scheduleLast", { when: when(current().synced_at) })}</Show>
              </p>
            </section>

            <section class="setting">
              <h2>{t("sourceTitle")}</h2>
              <p class="sentence">{tx("sourceSentence", { repo: <a href={`${current().host.replace(/\/+$/, "")}/${current().owner}/${current().repo}`} target="_blank" rel="noreferrer">{current().owner}/{current().repo}</a>, service: current().provider === "github" ? "GitHub" : "Gitea" })}</p>
              <p class="hint">{t("sourceDetails", { branch: current().branch, host: current().host.replace(/^https?:\/\//, ""), channel: current().default_channel })}</p>
              <Show when={editing()} fallback={<div class="actions"><button type="button" onClick={() => setEditing(true)}>{t("sourceChange")}</button></div>}>
                <form onSubmit={event => { event.preventDefault(); void work(async () => {
                  await callAction("projects.connect", { project: props.project, owner: form().owner.trim(), repo: form().repo.trim(), branch: form().branch.trim() || "main", catalogPath: form().file.trim(), defaultChannel: form().channel.trim() || "stable" });
                  await load();
                  setEditing(false);
                  refreshWorkspace();
                  pushToast(t("settingsSaved"), "success");
                }); }}>
                  <div class="pair">
                    <label>{t("repoOwner")}<input value={form().owner} onInput={event => field("owner", event.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
                    <label>{t("repoName")}<input value={form().repo} onInput={event => field("repo", event.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
                  </div>
                  <div class="pair">
                    <label>{t("branch")}<input value={form().branch} onInput={event => field("branch", event.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
                    <label>{t("fileLabelOptional")}<input value={form().file} onInput={event => field("file", event.currentTarget.value)} placeholder={t("fileFinds")} autocomplete="off" spellcheck={false} /></label>
                  </div>
                  <label>{t("channel")}<input value={form().channel} onInput={event => field("channel", event.currentTarget.value)} required autocomplete="off" spellcheck={false} /></label>
                  <p class="hint">{t("channelHint")}</p>
                  <div class="actions">
                    <button type="submit" class="primary" disabled={busy() || !changed()}>{t("save")}</button>
                    <button type="button" onClick={() => { setEditing(false); void load(); }}>{t("cancel")}</button>
                  </div>
                </form>
              </Show>
            </section>

            <Show when={unused().length}>
              <section class="setting">
                <h2>{tn("unusedTitle", unused().length)}</h2>
                <p class="hint">{t("unusedText")}</p>
                <details class="more"><summary>{t("unusedShow")}</summary><p class="keys-list">{unused().slice(0, 200).join(", ")}</p></details>
                <div class="actions"><button type="button" disabled={busy()} onClick={() => setAsking("cleanup")}>{t("cleanup")}</button></div>
              </section>
            </Show>

            <section class="setting">
              <h2>{t("disconnectTitle", { project: projectName(props.project) })}</h2>
              <p class="hint">{t("disconnectText")}</p>
              <div class="actions"><button type="button" class="danger-quiet" disabled={busy()} onClick={() => setAsking("disconnect")}>{t("disconnect")}</button></div>
            </section>

            <Dialog open={asking() === "cleanup"} title={tn("cleanupAsk", unused().length)} confirm={t("cleanup")} danger onConfirm={() => void cleanup()} onClose={() => setAsking("")}><p>{t("cleanupText")}</p></Dialog>
            <Dialog open={asking() === "disconnect"} title={t("disconnectTitle", { project: projectName(props.project) })} confirm={t("disconnect")} danger onConfirm={() => void disconnect()} onClose={() => setAsking("")}><p>{t("disconnectText")}</p></Dialog>
          </>
        )}
      </Show>
    </div>
  );
}
