import type { SQL } from "bun";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { listProxyModels, makeTranslator, proxyBaseUrl, type ProxyOptions } from "./ai";

export type Translator = ReturnType<typeof makeTranslator>;

/** A user's saved preferences; empty strings mean "not set". The API key is stored encrypted. */
export type StoredUserSettings = {
  uiLocale: string;
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
};

/** Where the effective AI connection comes from. */
export type AiSource = "account" | "server" | "none";

export type EffectiveAi = { source: AiSource; options?: ProxyOptions };

/** What the account page shows. The API key itself is never returned. */
export type AccountAiView = {
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  model: string;
  source: AiSource;
  effectiveModel: string;
  server: { configured: boolean; host: string; model: string };
  canStoreApiKey: boolean;
};

export type SettingsPatch = {
  uiLocale?: string;
  ai?: { baseUrl?: string; apiKey?: string; model?: string };
};

const empty: StoredUserSettings = { uiLocale: "", aiBaseUrl: "", aiApiKey: "", aiModel: "" };

/**
 * Encrypts per-user API keys at rest with AES-256-GCM. The key is derived from a server secret,
 * so a database dump alone does not reveal them. Rotating the secret makes stored keys unreadable,
 * and users have to enter them again.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = createHash("sha256").update("schmaeh:user-secrets:v1\0").update(secret).digest();
  }

  static fromEnv(env: Record<string, string | undefined>): SecretBox | undefined {
    const secret = [env.SCHMAEH_SECRETS_KEY, env.OAUTH_SESSION_SECRET, env.SESSION_SECRET, env.SCHMAEH_ADMIN_TOKEN, env.OAUTH_CLIENT_SECRET]
      .map(value => value?.trim())
      .find(value => value && value.length >= 16);
    return secret ? new SecretBox(secret) : undefined;
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
  }

  open(sealed: string): string | undefined {
    const [version, iv, tag, data] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || data === undefined) return undefined;
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      return undefined;
    }
  }
}

/**
 * The connection a user's jobs use. A user's own proxy needs both URL and key; the server's
 * API key is never sent to a URL a user entered. The model is the user's, else the server's.
 */
export function effectiveAi(server: ProxyOptions | undefined, user: { baseUrl: string; apiKey?: string; model: string }): EffectiveAi {
  const model = user.model.trim() || server?.model || "";
  if (user.baseUrl && user.apiKey) {
    return model ? { source: "account", options: { baseUrl: user.baseUrl, apiKey: user.apiKey, model } } : { source: "none" };
  }
  if (server) return { source: "server", options: { ...server, model: user.model.trim() || server.model } };
  return { source: "none" };
}

function hint(apiKey: string | undefined): string {
  return apiKey && apiKey.length >= 8 ? `…${apiKey.slice(-4)}` : apiKey ? "…" : "";
}

/** Per-user settings, and the AI translators built from them. */
export class AccountSettings {
  constructor(
    private readonly db: SQL | undefined,
    private readonly server: ProxyOptions | undefined,
    private readonly box: SecretBox | undefined,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async load(subject: string): Promise<StoredUserSettings> {
    if (!this.db) return empty;
    const [row] = await this.db`SELECT ui_locale, ai_base_url, ai_api_key, ai_model FROM user_settings WHERE subject = ${subject}`;
    if (!row) return empty;
    return {
      uiLocale: (row.ui_locale as string) || "",
      aiBaseUrl: (row.ai_base_url as string) || "",
      aiApiKey: (row.ai_api_key as string) || "",
      aiModel: (row.ai_model as string) || "",
    };
  }

  private async resolve(subject: string | undefined): Promise<{ stored: StoredUserSettings; apiKey?: string; ai: EffectiveAi }> {
    const stored = subject ? await this.load(subject) : empty;
    const apiKey = stored.aiApiKey ? this.box?.open(stored.aiApiKey) : undefined;
    return { stored, apiKey, ai: effectiveAi(this.server, { baseUrl: stored.aiBaseUrl, apiKey, model: stored.aiModel }) };
  }

  /**
   * The translator for jobs started or owned by [subject]. Without a user (admin token,
   * Schmäh's own catalog) it is the server's CLIPROXY_* configuration.
   */
  async translatorFor(subject: string | undefined): Promise<Translator | undefined> {
    try {
      const { ai } = await this.resolve(subject);
      return ai.options && makeTranslator(ai.options, this.fetcher);
    } catch (err) {
      console.error("Could not load AI settings:", err instanceof Error ? err.message : err);
      return undefined;
    }
  }

  async view(subject: string): Promise<{ uiLocale: string; ai: AccountAiView }> {
    const { stored, apiKey, ai } = await this.resolve(subject);
    return {
      uiLocale: stored.uiLocale,
      ai: {
        baseUrl: stored.aiBaseUrl,
        hasApiKey: Boolean(apiKey),
        apiKeyHint: hint(apiKey),
        model: stored.aiModel,
        source: ai.source,
        effectiveModel: ai.options?.model ?? "",
        server: {
          configured: Boolean(this.server),
          host: this.server ? new URL(this.server.baseUrl).host : "",
          model: this.server?.model ?? "",
        },
        canStoreApiKey: Boolean(this.box),
      },
    };
  }

  /** Models offered by the user's effective connection (empty when unreachable). */
  async models(subject: string): Promise<string[]> {
    const { ai } = await this.resolve(subject);
    return ai.options ? listProxyModels(ai.options, this.fetcher) : [];
  }

  /** Validates and saves [patch]; throws a user-facing Error for invalid input. */
  async update(subject: string, patch: SettingsPatch, normalizeLocale: (tag: string) => string | undefined): Promise<void> {
    if (!this.db) throw new Error("PostgreSQL unavailable");
    const current = await this.load(subject);
    const next = { ...current };
    if (patch.uiLocale !== undefined) {
      const value = patch.uiLocale.trim();
      if (value) {
        const canonical = normalizeLocale(value);
        if (!canonical) throw new Error("Use a valid BCP-47 locale tag");
        next.uiLocale = canonical;
      } else {
        next.uiLocale = "";
      }
    }
    if (patch.ai?.baseUrl !== undefined) {
      const value = patch.ai.baseUrl.trim();
      if (value.length > 500) throw new Error("Proxy URL is too long");
      // Accounts may only use HTTPS: the server would otherwise call loopback/plain-HTTP URLs a user typed in.
      next.aiBaseUrl = value ? proxyBaseUrl(value, { allowLoopbackHttp: false }) : "";
      // A different proxy must not receive the key entered for the previous one.
      if (next.aiBaseUrl !== current.aiBaseUrl && patch.ai.apiKey === undefined) next.aiApiKey = "";
    }
    if (patch.ai?.apiKey !== undefined) {
      const value = patch.ai.apiKey.trim();
      if (value.length > 4000) throw new Error("API key is too long");
      if (value && !this.box) throw new Error("Set SCHMAEH_SECRETS_KEY on the server to store API keys");
      next.aiApiKey = value ? this.box!.seal(value) : "";
    }
    if (patch.ai?.model !== undefined) {
      const value = patch.ai.model.trim();
      if (value.length > 200) throw new Error("Model name is too long");
      next.aiModel = value;
    }
    await this.db`INSERT INTO user_settings (subject, ui_locale, ai_base_url, ai_api_key, ai_model, updated_at)
      VALUES (${subject}, ${next.uiLocale}, ${next.aiBaseUrl}, ${next.aiApiKey}, ${next.aiModel}, now())
      ON CONFLICT (subject) DO UPDATE SET
        ui_locale = excluded.ui_locale,
        ai_base_url = excluded.ai_base_url,
        ai_api_key = excluded.ai_api_key,
        ai_model = excluded.ai_model,
        updated_at = now()`;
  }
}
