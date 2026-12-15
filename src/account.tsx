import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { languages, locale, setLocale, t } from "./i18n";
import { apiRequest, pushToast } from "./live";
import type { AuthConfig, AuthUser, GitProvider } from "./wizard";

type AiSource = "account" | "server" | "none";

type AccountView = {
  user: AuthUser;
  uiLocale: string;
  ai: {
    baseUrl: string;
    hasApiKey: boolean;
    apiKeyHint: string;
    model: string;
    source: AiSource;
    effectiveModel: string;
    server: { configured: boolean; host: string; model: string };
    canStoreApiKey: boolean;
  };
};

type AiPatch = { baseUrl?: string; apiKey?: string; model?: string };

const writes = { ownedWrite: true };

/** Switches the interface language and, when signed in, remembers it on the account. */
export function chooseUiLocale(tag: string, signedIn: boolean) {
  void setLocale(tag);
  if (signedIn) {
    void apiRequest("/api/account/settings", "PUT", { uiLocale: tag }).catch(() => {
      // The language still applies in this browser.
    });
  }
}

function host(url: string) {
  try { return new URL(url).host; } catch { return url; }
}

export function AccountPage(props: { auth: AuthConfig; onClose: () => void }) {
  const [view, setView] = createSignal<AccountView | undefined>(undefined, writes);
  const [loadError, setLoadError] = createSignal("", writes);
  const [baseUrl, setBaseUrl] = createSignal("", writes);
  const [apiKey, setApiKey] = createSignal("", writes);
  const [model, setModel] = createSignal("", writes);
  const [models, setModels] = createSignal<string[] | undefined>(undefined, writes);
  const [modelSearch, setModelSearch] = createSignal("", writes);
  const [loadingModels, setLoadingModels] = createSignal(false, writes);
  const [saving, setSaving] = createSignal(false, writes);

  function apply(next: AccountView) {
    setView(next);
    setBaseUrl(next.ai.baseUrl);
    setApiKey("");
    setModel(next.ai.model);
  }

  async function load() {
    setLoadError("");
    try {
      apply(await apiRequest<AccountView>("/api/account/settings"));
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : t("unexpectedError"));
    }
  }

  async function save(ai: AiPatch, message = t("accountSaved")) {
    if (saving()) return;
    setSaving(true);
    try {
      apply(await apiRequest<AccountView>("/api/account/settings", "PUT", { ai }));
      setModels(undefined);
      pushToast(message, "success");
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : t("unexpectedError"), "error");
    } finally {
      setSaving(false);
    }
  }

  async function loadModels() {
    setLoadingModels(true);
    try {
      setModels((await apiRequest<{ models: string[] }>("/api/account/models")).models);
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : t("unexpectedError"), "error");
    } finally {
      setLoadingModels(false);
    }
  }

  const filteredModels = createMemo(() => {
    const q = modelSearch().trim().toLowerCase();
    const list = models() ?? [];
    return q ? list.filter(id => id.toLowerCase().includes(q)) : list;
  });

  const dirty = createMemo(() => {
    const current = view();
    if (!current) return false;
    return baseUrl().trim() !== current.ai.baseUrl || model().trim() !== current.ai.model || apiKey().trim() !== "";
  });

  onSettled(() => { void load(); });

  return (
    <section class="settings-page account-page" aria-label={t("accountSettings")}>
      <div class="overview-head">
        <div>
          <h1>{t("accountSettings")}</h1>
          <p class="hint">{t("accountSubtitle")}</p>
        </div>
        <button type="button" class="quiet" onClick={props.onClose}>{t("close")}</button>
      </div>

      <Show when={!loadError()} fallback={<p class="hint">{loadError()}</p>}>
        <Show when={view()} fallback={<p class="working">{t("working")}</p>}>
          {current => (
            <>
              <div class="settings-card">
                <h2>{t("accountProfile")}</h2>
                <div class="account-profile">
                  <Show
                    when={current().user.picture}
                    fallback={
                      <span class="avatar account-avatar" aria-hidden="true">
                        {(current().user.name || current().user.username || current().user.email || "S").slice(0, 1).toUpperCase()}
                      </span>
                    }
                  >
                    {src => <img class="avatar-img account-avatar" src={src()} alt="" width="56" height="56" />}
                  </Show>
                  <div class="account-identity">
                    <strong>{current().user.name || current().user.username || current().user.sub}</strong>
                    <Show when={current().user.email}><span class="hint">{current().user.email}</span></Show>
                    <span class="hint">{t("accountSignedInWith", { provider: props.auth.providerName ?? "Quickme" })}</span>
                  </div>
                </div>

                <span class="profile-section-label">{t("accountLinkedAccounts")}</span>
                <div class="provider-grid">
                  <For each={["gitea", "github"] as GitProvider[]}>{kind => {
                    const linked = () => current().user.linkedAccounts?.[kind];
                    return (
                      <div class="provider-card">
                        <div class="provider-card-head">
                          <strong>{kind === "gitea" ? "Gitea" : "GitHub"}</strong>
                          <Show when={linked()} fallback={<span class="badge">{t("notLinked")}</span>}>
                            <span class="badge linked">{t("linkedViaQuickme")}</span>
                          </Show>
                        </div>
                        <Show when={linked()}>
                          {acc => (
                            <p class="hint">
                              <code>@{acc().username || acc().userId}</code> · {host(acc().host)}
                            </p>
                          )}
                        </Show>
                      </div>
                    );
                  }}</For>
                </div>
                <Show when={!current().user.linkedAccounts?.gitea || !current().user.linkedAccounts?.github}>
                  <p class="hint">{t("accountLinkHint", { provider: props.auth.providerName ?? "Quickme" })}</p>
                </Show>
              </div>

              <div class="settings-card">
                <h2>{t("language")}</h2>
                <p class="hint">{t("accountLanguageHint")}</p>
                <div class="lang-options account-langs" role="radiogroup" aria-label={t("language")}>
                  <For each={Object.entries(languages())}>{([tag, name]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={locale() === tag ? "true" : "false"}
                      class="lang-option"
                      data-active={locale() === tag ? "" : undefined}
                      lang={tag}
                      onClick={() => chooseUiLocale(tag, true)}
                    >
                      <span>{name}</span>
                      <code>{tag}</code>
                    </button>
                  )}</For>
                </div>
              </div>

              <div class="settings-card">
                <h2>{t("accountAgent")}</h2>
                <p class="hint">{t("accountAgentHint")}</p>
                <p class="account-status" data-source={current().ai.source}>
                  <Show when={current().ai.source === "account"}>
                    {t("accountAgentOwn", { host: host(current().ai.baseUrl), model: current().ai.effectiveModel })}
                  </Show>
                  <Show when={current().ai.source === "server"}>
                    {t("accountAgentServer", { host: current().ai.server.host, model: current().ai.effectiveModel })}
                  </Show>
                  <Show when={current().ai.source === "none"}>{t("accountAgentNone")}</Show>
                </p>
                <Show when={current().ai.baseUrl && !current().ai.hasApiKey}>
                  <p class="hint account-warning">{t("accountIncompleteProxy")}</p>
                </Show>

                <form
                  class="wizard-body"
                  onSubmit={e => {
                    e.preventDefault();
                    const patch: AiPatch = { baseUrl: baseUrl().trim(), model: model().trim() };
                    if (apiKey().trim()) patch.apiKey = apiKey().trim();
                    void save(patch);
                  }}
                >
                  <label>
                    {t("accountProxyUrl")}
                    <input
                      type="url"
                      value={baseUrl()}
                      onInput={e => setBaseUrl(e.currentTarget.value)}
                      placeholder={current().ai.server.host ? `https://${current().ai.server.host}/v1` : "https://ai.example.com/v1"}
                      autocomplete="off"
                      spellcheck={false}
                    />
                    <span class="hint">{t("accountProxyUrlHint")}</span>
                  </label>
                  <label>
                    {t("accountApiKey")}
                    <input
                      type="password"
                      value={apiKey()}
                      onInput={e => setApiKey(e.currentTarget.value)}
                      placeholder={current().ai.hasApiKey ? t("accountApiKeySaved", { hint: current().ai.apiKeyHint }) : t("accountApiKeyNeeded")}
                      autocomplete="new-password"
                      spellcheck={false}
                      disabled={!current().ai.canStoreApiKey}
                    />
                    <Show when={!current().ai.canStoreApiKey}>
                      <span class="hint account-warning">{t("accountApiKeyStorageDisabled")}</span>
                    </Show>
                  </label>
                  <label>
                    {t("accountModel")}
                    <input
                      value={model()}
                      onInput={e => setModel(e.currentTarget.value)}
                      placeholder={current().ai.server.model ? t("accountModelPlaceholder", { model: current().ai.server.model }) : ""}
                      autocomplete="off"
                      spellcheck={false}
                    />
                  </label>
                  <div class="overview-actions">
                    <button type="submit" class="primary" disabled={saving() || !dirty()}>{t("accountSave")}</button>
                    <Show when={current().ai.hasApiKey}>
                      <button type="button" class="quiet" disabled={saving()} onClick={() => void save({ apiKey: "" }, t("accountKeyRemoved"))}>
                        {t("accountRemoveKey")}
                      </button>
                    </Show>
                    <Show when={current().ai.baseUrl || current().ai.model || current().ai.hasApiKey}>
                      <button
                        type="button"
                        class="quiet"
                        disabled={saving()}
                        onClick={() => void save({ baseUrl: "", apiKey: "", model: "" }, t("accountUsingServerDefaults"))}
                      >
                        {t("accountUseServerDefaults")}
                      </button>
                    </Show>
                  </div>
                </form>

                <Show when={current().ai.source !== "none"}>
                  <div class="wizard-body">
                    <Show
                      when={models()}
                      fallback={
                        <button type="button" class="quiet" disabled={loadingModels()} onClick={() => void loadModels()}>
                          {loadingModels() ? t("working") : t("accountLoadModels")}
                        </button>
                      }
                    >
                      {list => (
                        <Show when={list().length} fallback={<p class="hint">{t("accountNoModels")}</p>}>
                          <label>
                            {t("accountAvailableModels", { count: list().length })}
                            <input
                              type="search"
                              value={modelSearch()}
                              onInput={e => setModelSearch(e.currentTarget.value)}
                              placeholder={t("accountModelsFilter")}
                            />
                          </label>
                          <ul class="model-list">
                            <For each={filteredModels()}>{modelId => (
                              <li>
                                <button
                                  type="button"
                                  class="model-option"
                                  data-active={current().ai.effectiveModel === modelId ? "" : undefined}
                                  disabled={saving()}
                                  onClick={() => {
                                    setModel(modelId);
                                    void save({ model: modelId }, t("accountModelSaved", { model: modelId }));
                                  }}
                                >
                                  <code>{modelId}</code>
                                  <Show when={current().ai.effectiveModel === modelId}>
                                    <span class="badge linked">{t("accountActive")}</span>
                                  </Show>
                                </button>
                              </li>
                            )}</For>
                          </ul>
                        </Show>
                      )}
                    </Show>
                  </div>
                </Show>
              </div>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}
