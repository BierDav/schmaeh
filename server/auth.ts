import type { SQL } from "bun";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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

export type SessionUser = {
  sub: string;
  name?: string;
  email?: string;
  username?: string;
  picture?: string;
  provider: string;
  linkedAccounts: Partial<Record<GitProvider, LinkedAccount>>;
};

export type SessionRecord = {
  id: string;
  user: SessionUser;
  accessToken?: string;
  refreshToken?: string;
  accessTokenExpiresAt?: number;
};

export type OAuthProviderConfig = {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  scopes: string[];
  redirectUri?: string;
  giteaUrl: string;
  sessionSecret: string;
  m2m?: {
    clientId: string;
    clientSecret: string;
    resource: string;
    apiBase: string;
  };
};

type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  end_session_endpoint?: string;
};

const STATE_COOKIE = "schmaeh_oauth_state";
const SESSION_COOKIE = "schmaeh_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const QUICKME_LOGTO_ISSUER = "https://auth.quickme.at/oidc";
const DEFAULT_GITEA_URL = "https://gitea.quickme.at";
const DEFAULT_SCOPES = ["openid", "profile", "email", "identities", "offline_access"];

const discoveryCache = new Map<string, { value: OidcDiscovery; expiresAt: number }>();

export function oauthConfig(env: Record<string, string | undefined>): OAuthProviderConfig | undefined {
  const provider = (env.OAUTH_PROVIDER ?? "").trim().toLowerCase();
  const isQuickme = provider === "quickme" || provider === "quickme-logto" || Boolean(env.QUICKME_LOGTO_CLIENT_ID);
  const issuer = (env.OAUTH_ISSUER ?? (isQuickme ? QUICKME_LOGTO_ISSUER : "")).trim().replace(/\/+$/, "");
  const clientId = (env.OAUTH_CLIENT_ID ?? env.QUICKME_LOGTO_CLIENT_ID ?? "").trim();
  if (!issuer || !clientId) return undefined;

  const quickmeIssuer = isQuickme || issuer.includes("auth.quickme.at");
  const clientSecret = (env.OAUTH_CLIENT_SECRET ?? env.QUICKME_LOGTO_CLIENT_SECRET ?? "").trim() || undefined;
  const scopesRaw = (env.OAUTH_SCOPES ?? "").trim();
  const scopes = scopesRaw ? scopesRaw.split(/\s+/).filter(Boolean) : DEFAULT_SCOPES;
  const name = (env.OAUTH_PROVIDER_NAME ?? (quickmeIssuer ? "Quickme" : "OAuth")).trim();
  const redirectUri = (env.OAUTH_REDIRECT_URI ?? "").trim() || undefined;
  const giteaUrl = (env.GITEA_URL ?? DEFAULT_GITEA_URL).trim().replace(/\/+$/, "");
  const sessionSecret = (env.OAUTH_SESSION_SECRET ?? env.SESSION_SECRET ?? env.SCHMAEH_ADMIN_TOKEN ?? clientSecret ?? clientId).trim();
  const m2mClientId = (env.LOGTO_M2M_CLIENT_ID ?? "").trim();
  const m2mClientSecret = (env.LOGTO_M2M_CLIENT_SECRET ?? "").trim();
  const m2mResource = (env.LOGTO_API_RESOURCE ?? "https://default.logto.app/api").trim();
  const m2mApiBase = (env.LOGTO_API_BASE ?? new URL(issuer).origin).trim().replace(/\/+$/, "");

  return {
    id: quickmeIssuer ? "quickme-logto" : "oidc",
    name,
    issuer,
    clientId,
    clientSecret,
    scopes,
    redirectUri,
    giteaUrl,
    sessionSecret,
    ...(m2mClientId && m2mClientSecret
      ? { m2m: { clientId: m2mClientId, clientSecret: m2mClientSecret, resource: m2mResource, apiBase: m2mApiBase } }
      : {}),
  };
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: string, secret: string): string {
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verify(token: string, secret: string): string | undefined {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const payload = token.slice(0, dot);
  const provided = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (provided.length !== expected.length) return undefined;
  if (!timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return undefined;
  return payload;
}

function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("Cookie");
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function isSecureRequest(request: Request): boolean {
  const proto = request.headers.get("X-Forwarded-Proto");
  if (proto) return proto.split(",")[0]!.trim().toLowerCase() === "https";
  return new URL(request.url).protocol === "https:";
}

function formatCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function resolveRedirectUri(request: Request, config: OAuthProviderConfig): string {
  if (config.redirectUri) return config.redirectUri;
  const url = new URL(request.url);
  const proto = request.headers.get("X-Forwarded-Proto")?.split(",")[0]?.trim() || url.protocol.replace(/:$/, "");
  const host = request.headers.get("X-Forwarded-Host")?.split(",")[0]?.trim() || request.headers.get("Host") || url.host;
  return `${proto}://${host}/api/auth/callback`;
}

export async function discoverOidc(issuer: string, fetcher: typeof fetch = fetch): Promise<OidcDiscovery> {
  const cached = discoveryCache.get(issuer);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetcher(`${issuer}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`OIDC discovery failed (${response.status})`);
  const doc = (await response.json()) as Partial<OidcDiscovery>;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.userinfo_endpoint) {
    throw new Error("OIDC discovery document is missing required endpoints");
  }
  const value: OidcDiscovery = {
    issuer: doc.issuer ?? issuer,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    userinfo_endpoint: doc.userinfo_endpoint,
    end_session_endpoint: doc.end_session_endpoint,
  };
  discoveryCache.set(issuer, { value, expiresAt: Date.now() + 15 * 60 * 1000 });
  return value;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function extractLinkedIdentities(
  userinfo: Record<string, unknown>,
  giteaUrl = DEFAULT_GITEA_URL,
): Partial<Record<GitProvider, LinkedAccount>> {
  const result: Partial<Record<GitProvider, LinkedAccount>> = {};
  const identities = asRecord(userinfo.identities);
  if (!identities) return result;

  for (const [target, rawEntry] of Object.entries(identities)) {
    const lower = target.toLowerCase();
    const provider: GitProvider | undefined = lower.includes("github")
      ? "github"
      : lower.includes("gitea")
        ? "gitea"
        : undefined;
    if (!provider || result[provider]) continue;

    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const details = asRecord(entry.details);
    const rawData = asRecord(details?.rawData);
    const rawUserInfo = asRecord(rawData?.userInfo);
    const userId = asString(entry.userId) ?? asString(details?.id) ?? "";
    const username =
      asString(rawUserInfo?.login) ??
      asString(rawUserInfo?.username) ??
      asString(rawData?.login) ??
      asString(rawData?.username) ??
      asString(details?.username) ??
      asString(details?.login) ??
      asString(details?.preferred_username) ??
      asString(details?.name);
    const name = asString(details?.name) ?? asString(rawUserInfo?.name) ?? asString(rawData?.full_name) ?? asString(rawData?.name);
    const email = asString(details?.email) ?? asString(rawUserInfo?.email) ?? asString(rawData?.email);
    const avatar = asString(details?.avatar) ?? asString(rawUserInfo?.avatar_url) ?? asString(rawData?.avatar_url);

    result[provider] = {
      provider,
      target,
      userId,
      username,
      name,
      email,
      avatar,
      host: provider === "github" ? "https://github.com" : giteaUrl,
    };
  }
  return result;
}

export async function createLoginRedirect(
  request: Request,
  config: OAuthProviderConfig,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const discovery = await discoverOidc(config.issuer, fetcher);
  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = new Bun.CryptoHasher("sha256").update(codeVerifier).digest("base64url");
  const redirectUri = resolveRedirectUri(request, config);

  const authUrl = new URL(discovery.authorization_endpoint);
  authUrl.searchParams.set("client_id", config.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", config.scopes.join(" "));
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  // Without this, OpenID providers ignore offline_access and the login ends with its first access token.
  if (config.scopes.includes("offline_access")) authUrl.searchParams.set("prompt", "consent");

  const statePayload = base64url(JSON.stringify({
    state,
    codeVerifier,
    redirectUri,
    exp: Date.now() + STATE_TTL_MS,
  }));
  const cookie = formatCookie(
    STATE_COOKIE,
    sign(statePayload, config.sessionSecret),
    Math.floor(STATE_TTL_MS / 1000),
    isSecureRequest(request),
  );

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      "Set-Cookie": cookie,
      "Cache-Control": "no-store",
    },
  });
}

export async function handleOAuthCallback(
  request: Request,
  db: SQL,
  config: OAuthProviderConfig,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  if (error) {
    const desc = url.searchParams.get("error_description") ?? error;
    return new Response(null, {
      status: 302,
      headers: { Location: `/?authError=${encodeURIComponent(desc)}`, "Cache-Control": "no-store" },
    });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(request);
  const rawState = cookies[STATE_COOKIE];
  if (!code || !state || !rawState) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=invalid_oauth_state", "Cache-Control": "no-store" },
    });
  }

  const verifiedState = verify(rawState, config.sessionSecret);
  if (!verifiedState) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=invalid_oauth_signature", "Cache-Control": "no-store" },
    });
  }

  let parsedState: { state: string; codeVerifier: string; redirectUri: string; exp: number };
  try {
    parsedState = JSON.parse(Buffer.from(verifiedState, "base64url").toString("utf8"));
  } catch {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=corrupt_oauth_state", "Cache-Control": "no-store" },
    });
  }

  if (parsedState.state !== state || parsedState.exp < Date.now()) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=expired_oauth_state", "Cache-Control": "no-store" },
    });
  }

  const discovery = await discoverOidc(config.issuer, fetcher);
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: parsedState.redirectUri,
    client_id: config.clientId,
    code_verifier: parsedState.codeVerifier,
  });
  if (config.clientSecret) tokenBody.set("client_secret", config.clientSecret);

  const tokenRes = await fetcher(discovery.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: tokenBody.toString(),
  });
  if (!tokenRes.ok) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=token_exchange_failed", "Cache-Control": "no-store" },
    });
  }
  const tokenData = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=missing_access_token", "Cache-Control": "no-store" },
    });
  }

  const userRes = await fetcher(discovery.userinfo_endpoint, {
    headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
  });
  if (!userRes.ok) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=userinfo_failed", "Cache-Control": "no-store" },
    });
  }
  const userinfo = (await userRes.json()) as Record<string, unknown>;
  const sub = asString(userinfo.sub);
  if (!sub) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/?authError=missing_subject", "Cache-Control": "no-store" },
    });
  }

  const profile: SessionUser = {
    sub,
    name: asString(userinfo.name),
    email: asString(userinfo.email),
    username: asString(userinfo.username) ?? asString(userinfo.preferred_username),
    picture: asString(userinfo.picture),
    provider: config.id,
    linkedAccounts: extractLinkedIdentities(userinfo, config.giteaUrl),
  };

  const sessionId = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const accessTokenExpiresAt = Date.now() + (typeof tokenData.expires_in === "number" ? tokenData.expires_in : 3600) * 1000;
  const stored = {
    ...profile,
    _accessToken: tokenData.access_token,
    ...(tokenData.refresh_token ? { _refreshToken: tokenData.refresh_token } : {}),
    _accessTokenExpiresAt: accessTokenExpiresAt,
  };
  await db`INSERT INTO sessions (id, subject, provider, profile, expires_at)
    VALUES (${sessionId}, ${sub}, ${config.id}, ${JSON.stringify(stored)}::text::jsonb, ${expiresAt.toISOString()})`;

  const secure = isSecureRequest(request);
  const headers = new Headers({
    Location: "/",
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", formatCookie(STATE_COOKIE, "", 0, secure));
  headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, sign(sessionId, config.sessionSecret), Math.floor(SESSION_TTL_MS / 1000), secure));
  return new Response(null, { status: 302, headers });
}

export async function getSessionRecord(
  request: Request,
  db: SQL | undefined,
  config: OAuthProviderConfig | undefined,
): Promise<SessionRecord | undefined> {
  if (!db || !config) return undefined;
  const raw = parseCookies(request)[SESSION_COOKIE];
  if (!raw) return undefined;
  const sessionId = verify(raw, config.sessionSecret);
  if (!sessionId) return undefined;
  const [row] = await db`SELECT profile FROM sessions WHERE id = ${sessionId} AND expires_at > now()`;
  return row?.profile ? sessionRecord(sessionId, row.profile) : undefined;
}

/**
 * A user's latest login, for work done on their behalf without a browser. It outlasts the browser
 * session: expiry and signing out only end what the cookie can do.
 */
export async function latestSession(db: SQL, subject: string | null): Promise<SessionRecord | undefined> {
  if (!subject) return undefined;
  const [row] = await db`SELECT id, profile FROM sessions
    WHERE subject = ${subject}
    ORDER BY created_at DESC LIMIT 1`;
  return row ? sessionRecord(row.id, row.profile) : undefined;
}

function sessionRecord(id: string, profile: SessionUser & {
  _accessToken?: string;
  _refreshToken?: string;
  _accessTokenExpiresAt?: number;
}): SessionRecord {
  const { _accessToken, _refreshToken, _accessTokenExpiresAt, ...user } = profile;
  return {
    id,
    user,
    accessToken: typeof _accessToken === "string" ? _accessToken : undefined,
    refreshToken: typeof _refreshToken === "string" ? _refreshToken : undefined,
    accessTokenExpiresAt: typeof _accessTokenExpiresAt === "number" ? _accessTokenExpiresAt : undefined,
  };
}

async function refreshSessionToken(
  db: SQL,
  config: OAuthProviderConfig,
  session: SessionRecord,
  fetcher: typeof fetch,
): Promise<string | undefined> {
  const discovery = await discoverOidc(config.issuer, fetcher);
  // One refresh at a time: a provider may end the whole login when a replaced refresh token is used again.
  return await db.begin(async tx => {
    const [row] = await tx`SELECT profile FROM sessions WHERE id = ${session.id} FOR UPDATE`;
    if (!row) return undefined;
    const current = sessionRecord(session.id, row.profile);
    const refreshedMeanwhile = current.accessToken !== session.accessToken;
    Object.assign(session, current);
    if (refreshedMeanwhile || !current.refreshToken) return current.accessToken;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: current.refreshToken,
      client_id: config.clientId,
    });
    if (config.clientSecret) body.set("client_secret", config.clientSecret);
    const res = await fetcher(discovery.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    if (res.ok && data.access_token) {
      session.accessToken = data.access_token;
      session.refreshToken = data.refresh_token ?? current.refreshToken;
      session.accessTokenExpiresAt = Date.now() + (typeof data.expires_in === "number" ? data.expires_in : 3600) * 1000;
    } else if (data.error === "invalid_grant") {
      // The login is over; only signing in again helps.
      session.accessToken = session.refreshToken = undefined;
    } else {
      return undefined;
    }
    const stored = {
      ...session.user,
      _accessToken: session.accessToken,
      _refreshToken: session.refreshToken,
      _accessTokenExpiresAt: session.accessTokenExpiresAt,
    };
    await tx`UPDATE sessions SET profile = ${JSON.stringify(stored)}::text::jsonb WHERE id = ${session.id}`;
    return session.accessToken;
  });
}

/**
 * Keeps the logins that API tokens and connected projects rely on usable without a browser: using a
 * login daily renews its refresh token, and the Git tokens the provider stores for it. Expired
 * sessions that nothing relies on are deleted.
 */
export async function maintainLogins(db: SQL, config: OAuthProviderConfig, fetcher: typeof fetch = fetch): Promise<void> {
  await db`DELETE FROM sessions s WHERE s.expires_at <= now() AND (
    EXISTS (SELECT 1 FROM sessions n WHERE n.subject = s.subject AND n.created_at > s.created_at)
    OR NOT EXISTS (SELECT 1 FROM api_tokens t WHERE t.subject = s.subject AND (t.expires_at IS NULL OR t.expires_at > now()))
      AND NOT EXISTS (SELECT 1 FROM project_connections p WHERE p.created_by = s.subject))`;
  const rows = await db`UPDATE sessions SET maintained_at = now()
    WHERE maintained_at < now() - interval '1 day'
      AND id IN (SELECT DISTINCT ON (subject) id FROM sessions ORDER BY subject, created_at DESC)
    RETURNING id, profile`;
  for (const row of rows) {
    const session = sessionRecord(row.id, row.profile);
    if (!session.refreshToken) continue;
    for (const linked of Object.values(session.user.linkedAccounts ?? {})) {
      await getFederatedAccessToken(config, session, linked.target, db, fetcher).catch(() => undefined);
    }
  }
}

export async function getFederatedAccessToken(
  config: OAuthProviderConfig | undefined,
  session: SessionRecord | undefined,
  target: string,
  db?: SQL,
  fetcher: typeof fetch = fetch,
): Promise<string | undefined> {
  if (!config || !session || !target || !db) return undefined;
  let token = session.accessToken;
  if ((!token || (session.accessTokenExpiresAt && session.accessTokenExpiresAt < Date.now() + 60_000)) && session.refreshToken) {
    token = (await refreshSessionToken(db, config, session, fetcher)) ?? token;
  }
  if (!token) return undefined;
  const apiBase = config.m2m?.apiBase ?? new URL(config.issuer).origin;
  const url = `${apiBase}/api/my-account/identities/${encodeURIComponent(target)}/access-token`;
  let res = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (res.status === 401 && session.refreshToken) {
    const refreshed = await refreshSessionToken(db, config, session, fetcher);
    if (refreshed) {
      res = await fetcher(url, {
        headers: { Authorization: `Bearer ${refreshed}`, Accept: "application/json" },
      });
    }
  }
  if (!res.ok) return undefined;
  const data = (await res.json()) as { accessToken?: string; access_token?: string };
  return asString(data.accessToken) ?? asString(data.access_token);
}

export async function logoutSession(
  request: Request,
  db: SQL | undefined,
  config: OAuthProviderConfig | undefined,
): Promise<Response> {
  const secure = isSecureRequest(request);
  if (db && config) {
    const raw = parseCookies(request)[SESSION_COOKIE];
    const sessionId = raw ? verify(raw, config.sessionSecret) : undefined;
    if (sessionId) await db`UPDATE sessions SET expires_at = now() WHERE id = ${sessionId} AND expires_at > now()`;
  }
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" });
  headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, "", 0, secure));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
