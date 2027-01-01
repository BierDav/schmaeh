/** What belongs to a person and not to an app: their language, Git accounts, AI connection and tokens. */
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { ActionInput } from "../shared/actions";
import type { AuthUser, GitProvider } from "./connect-types";
import { auth, workspace } from "./data";
import { languages, locale, region, setLocale, t, tx } from "./i18n";
import { callAction, pushToast } from "./live";
import { route } from "./router";
import { sayError } from "./text-actions";
import { Choice } from "./choice";
import { Dialog, Failed, projectName, Waiting } from "./ui";

type AccountView = {
  user: AuthUser;
  uiLocale: string;
  ai: {
    baseUrl: string;
    hasApiKey: boolean;
    apiKeyHint: string;
    model: string;
    source: "account" | "server" | "none";
    effectiveModel: string;
    server: { configured: boolean; host: string; model: string };
    canStoreApiKey: boolean;
  };
};
type AiPatch = Omit<ActionInput<"account.update">, "uiLocale">;
type ApiToken = { id: string; name: string; hint: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null; projects: string[] | null };

const writes = { ownedWrite: true };

/** Switches the interface language and, when signed in, remembers it on the account. */
export function chooseUiLocale(tag: string, signedIn: boolean) {
  void setLocale(tag).then(works => { if (!works) pushToast(t("uiMissing", { language: languages()[tag] ?? tag })); });
  // The language still applies in this browser when the account can't be reached.
  if (signedIn) void callAction("account.update", { uiLocale: tag }).catch(() => {});
}

const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const day = (value: string) => new Date(value).toLocaleDateString(region(), { day: "numeric", month: "long", year: "numeric" });

function ApiTokens(props: { onReady: () => void }) {
  const [tokens, setTokens] = createSignal<ApiToken[]>([], writes);
  const [name, setName] = createSignal("", writes);
  const [expiry, setExpiry] = createSignal("365", writes);
  /** Undefined: it works for everything. */
  const [only, setOnly] = createSignal<string[] | undefined>(undefined, writes);
  const [created, setCreated] = createSignal<{ id: string; token: string } | undefined>(undefined, writes);
  const [ending, setEnding] = createSignal<ApiToken | undefined>(undefined, writes);
  const [busy, setBusy] = createSignal(false, writes);
  const [making, setMaking] = createSignal(false, writes);

  async function run(task: () => Promise<void>) {
    if (busy()) return;
    setBusy(true);
    try {
      await task();
      setTokens((await callAction("tokens.list")).tokens);
    } catch (cause) { sayError(cause); } finally { setBusy(false); }
  }
  const create = (event: SubmitEvent) => {
    event.preventDefault();
    void run(async () => {
      const result: { token: string; apiToken: ApiToken } = await callAction("tokens.create", { name: name().trim(), expiresInDays: expiry() ? Number(expiry()) : undefined, projects: only() });
      setCreated({ id: result.apiToken.id, token: result.token });
      setName("");
      setOnly(undefined);
      setMaking(false);
    });
  };
  const revoke = () => {
    const token = ending()!;
    setEnding(undefined);
    void run(async () => {
      await callAction("tokens.revoke", { id: token.id });
      if (created()?.id === token.id) setCreated(undefined);
    });
  };
  onSettled(() => { void run(async () => {}).then(props.onReady); });

  return (
    <section class="setting" id="tokens">
      <h2>{t("tokensTitle")}</h2>
      <p class="hint">{t("tokensHint")}</p>
      <Show when={created()}>
        {made => (
          <div class="made" role="status">
            <strong>{t("tokensCreated")}</strong>
            <div class="with-button">
              <input readonly value={made().token} aria-label={t("tokensTitle")} onFocus={event => event.currentTarget.select()} spellcheck={false} />
              <button type="button" onClick={() => void navigator.clipboard.writeText(made().token).then(() => pushToast(t("tokensCopied"), "success"), () => pushToast(t("unexpectedError"), "error"))}>{t("copy")}</button>
            </div>
          </div>
        )}
      </Show>
      <Show when={tokens().length}>
        <ul class="tokens">
          <For each={tokens()}>{token => (
            <li>
              <p><strong>{token.name}</strong> <span class="hint">{token.hint}</span></p>
              <p class="hint">{token.lastUsedAt ? t("tokensLastUsed", { date: day(token.lastUsedAt) }) : t("tokensNeverUsed")} {token.expiresAt ? t("tokensExpires", { date: day(token.expiresAt) }) : t("tokensNoExpiry")}{token.projects ? ` ${t("tokensOnly", { apps: token.projects.map(projectName).join(", ") })}` : ""}</p>
              <button type="button" class="danger-quiet" disabled={busy()} onClick={() => setEnding(token)}>{t("tokensRevoke")}</button>
            </li>
          )}</For>
        </ul>
      </Show>
      <Show when={making()} fallback={<div class="actions"><button type="button" onClick={() => setMaking(true)}>{t("tokensCreate")}</button></div>}>
      <form onSubmit={create}>
        <div class="pair">
          <label>{t("tokensName")}<input value={name()} onInput={event => setName(event.currentTarget.value)} maxlength={80} placeholder={t("tokensNameExample")} required autocomplete="off" /></label>
          <span class="choice-field">{t("tokensExpiry")}
            <Choice label={t("tokensExpiry")} value={expiry()} onChoose={setExpiry}
              options={["30", "90", "365", ""].map(days => [days, days ? t("tokensDays", { days }) : t("tokensNever")])} />
          </span>
          <span class="choice-field">{t("tokensScope")}
            <Choice label={t("tokensScope")} value={only() ? "some" : ""} onChoose={value => setOnly(value ? [] : undefined)}
              options={[["", t("tokensScopeAll")], ["some", t("tokensScopeSome")]]} />
          </span>
        </div>
        <Show when={only()}>
          <fieldset aria-label={t("tokensScopeSome")}>
            <For each={workspace()?.projects ?? []}>{({ project }) => (
              <label class="check"><input type="checkbox" checked={only()?.includes(project)} onChange={event => { const on = event.currentTarget.checked; setOnly(all => on ? [...all ?? [], project] : all?.filter(item => item !== project)); }} />{projectName(project)}</label>
            )}</For>
          </fieldset>
        </Show>
        <div class="actions"><button type="submit" class="primary" disabled={busy() || !name().trim() || only()?.length === 0}>{t("tokensCreate")}</button><button type="button" onClick={() => setMaking(false)}>{t("cancel")}</button></div>
      </form>
      </Show>
      <Dialog open={Boolean(ending())} title={t("tokensRevokeTitle", { name: ending()?.name ?? "" })} confirm={t("tokensRevoke")} danger onConfirm={revoke} onClose={() => setEnding(undefined)}><p>{t("tokensRevokeText")}</p></Dialog>
    </section>
  );
}

/** Where Git accounts are linked: at whoever signs people in. */
function AccountLink() {
  const name = () => t("providerAccount", { provider: auth()?.providerName ?? "OAuth" });
  return <Show when={auth()?.issuer} fallback={name()}>{issuer => <a href={new URL(issuer()).origin} target="_blank" rel="noreferrer">{name()}</a>}</Show>;
}

export function AccountSettings() {
  const [view, setView] = createSignal<AccountView | undefined>(undefined, writes);
  const [tokensReady, setTokensReady] = createSignal(false, writes);
  const [loadError, setLoadError] = createSignal("", writes);
  const [baseUrl, setBaseUrl] = createSignal("", writes);
  const [apiKey, setApiKey] = createSignal("", writes);
  const [model, setModel] = createSignal("", writes);
  const [models, setModels] = createSignal<string[]>([], writes);
  const [saving, setSaving] = createSignal(false, writes);
  const [editing, setEditing] = createSignal(false, writes);
  const provider = () => auth()?.providerName ?? "OAuth";

  function apply(next: AccountView) {
    setView(next);
    setBaseUrl(next.ai.baseUrl);
    setApiKey("");
    setModel(next.ai.model);
    setEditing(false);
    setModels([]);
    // Only a help for typing the name: any model can be entered without it.
    if (next.ai.source !== "none") void callAction("account.models").then(answer => setModels(answer.models ?? []), () => {});
  }
  async function load() {
    setLoadError("");
    try {
      apply(await callAction("account.get"));
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : t("unexpectedError")); }
  }
  async function save(ai: AiPatch, message = t("settingsSaved")) {
    if (saving()) return;
    setSaving(true);
    try { apply(await callAction("account.update", ai)); pushToast(message, "success"); } catch (cause) { sayError(cause); } finally { setSaving(false); }
  }
  const dirty = createMemo(() => { const now = view(); return Boolean(now) && (baseUrl().trim() !== now!.ai.baseUrl || model().trim() !== now!.ai.model || apiKey().trim() !== ""); });
  onSettled(() => { void load(); });
  createEffect(() => {
    const hash = route().hash;
    // Presets sit below the token list, which loads after the account.
    if (hash === "#presets") return tokensReady() && hash;
    return view() && hash;
  }, hash => {
    if (!hash) return;
    const frame = requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  });

  return (
    <Show when={view()} fallback={<Show when={loadError()} fallback={<Waiting />}><Failed what={loadError()} retry={() => void load()} /></Show>}>
      {current => (
        <>
          <section class="setting" id="account">
            <h2>{t("account")}</h2>
            <div class="person">
              <Show when={current().user.picture} fallback={<span class="avatar large" aria-hidden="true">{(current().user.name || current().user.username || current().user.email || "S").slice(0, 1).toUpperCase()}</span>}>
                {src => <img class="avatar large" src={src()} alt="" width="56" height="56" />}
              </Show>
              <div>
                <p><strong>{current().user.name || current().user.username || current().user.sub}</strong></p>
                <p class="hint">{current().user.email}</p>
                <p class="hint">{t("signedInWith", { provider: provider() })}</p>
              </div>
            </div>
            <p class="sentence">{tx("speaks", { language: <Choice label={t("language")} value={locale()} options={Object.entries(languages())} onChoose={tag => chooseUiLocale(tag, true)} /> })}</p>
          </section>

          <section class="setting" id="ai">
            <h2>{t("aiTitle")}</h2>
            <p class="sentence">
              <Show when={current().ai.source === "account"}>{t("aiOwn", { host: host(current().ai.baseUrl), model: current().ai.effectiveModel })}</Show>
              <Show when={current().ai.source === "server"}>{t("aiServer", { host: current().ai.server.host, model: current().ai.effectiveModel })}</Show>
              <Show when={current().ai.source === "none"}>{t("aiNone")}</Show>
            </p>
            <Show when={current().ai.baseUrl && !current().ai.hasApiKey}><p class="trouble">{t("aiKeyMissing")}</p></Show>
            <Show when={editing() || current().ai.baseUrl || current().ai.hasApiKey || current().ai.model || current().ai.source === "none"} fallback={<div class="actions"><button type="button" onClick={() => setEditing(true)}>{t("aiUseOwn")}</button></div>}>
            <form onSubmit={event => {
              event.preventDefault();
              void save({ aiBaseUrl: baseUrl().trim(), aiModel: model().trim(), ...(apiKey().trim() ? { aiApiKey: apiKey().trim() } : {}) });
            }}>
              <label>{t("aiUrl")}
                <input type="url" value={baseUrl()} onInput={event => setBaseUrl(event.currentTarget.value)} placeholder={current().ai.server.host ? `https://${current().ai.server.host}/v1` : "https://ai.example.com/v1"} autocomplete="off" spellcheck={false} />
              </label>
              <p class="hint">{t("aiUrlHint")}</p>
              <div class="pair">
                <label>{t("aiKey")}
                  <input
                    type="password" value={apiKey()} onInput={event => setApiKey(event.currentTarget.value)} disabled={!current().ai.canStoreApiKey}
                    placeholder={current().ai.hasApiKey ? t("aiKeySaved", { hint: current().ai.apiKeyHint }) : t("aiKeyNeeded")} autocomplete="new-password" spellcheck={false}
                  />
                </label>
                <label>{t("aiModel")}
                  <Choice editable label={t("aiModel")} value={model()} onChoose={setModel}
                    options={models().map(name => [name, name])} placeholder={current().ai.server.model} />
                </label>
              </div>
              <Show when={!current().ai.canStoreApiKey}><p class="hint">{t("aiKeyDisabled")}</p></Show>
              <div class="actions">
                <button type="submit" class="primary" disabled={saving() || !dirty()}>{t("save")}</button>
                <Show when={current().ai.hasApiKey}><button type="button" disabled={saving()} onClick={() => void save({ aiApiKey: "" }, t("aiKeyRemoved"))}>{t("aiRemoveKey")}</button></Show>
                <Show when={current().ai.baseUrl || current().ai.model || current().ai.hasApiKey} fallback={<Show when={editing()}><button type="button" onClick={() => apply(current())}>{t("cancel")}</button></Show>}><button type="button" disabled={saving()} onClick={() => void save({ aiBaseUrl: "", aiApiKey: "", aiModel: "" })}>{t("aiUseServer")}</button></Show>
              </div>
            </form>
            </Show>
          </section>

          <section class="setting">
            <h2>{t("gitAccounts")}</h2>
            <ul class="accounts">
              <For each={["gitea", "github"] as GitProvider[]}>{kind => (
                <li><strong>{kind === "gitea" ? "Gitea" : "GitHub"}</strong>
                  <Show when={current().user.linkedAccounts?.[kind]} fallback={<span class="hint">{t("notLinked")}</span>}>{account => <span>{account().username || account().userId}, {host(account().host)}</span>}</Show>
                </li>
              )}</For>
            </ul>
            <Show when={!current().user.linkedAccounts?.gitea || !current().user.linkedAccounts?.github}><p class="hint">{tx("linkHint", { account: <AccountLink /> })}</p></Show>
          </section>

          <ApiTokens onReady={() => setTokensReady(true)} />
        </>
      )}
    </Show>
  );
}
