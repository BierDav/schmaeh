import type { SQL } from "bun";
import { createHash, randomBytes } from "node:crypto";
import { slug } from "../packages/client/src/protocol";
import { latestSession, type SessionRecord, type SessionUser } from "./auth";

/** What the account page and the CLI show. The token itself is only returned when it is created. */
export type ApiTokenView = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  /** The only projects it may use; null for everything its user can do. */
  projects: string[] | null;
};

const PREFIX = "schmaeh_";
// The token has 256 random bits, so a plain hash is enough.
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

function view(row: Record<string, unknown>): ApiTokenView {
  return {
    id: row.id as string,
    name: row.name as string,
    hint: row.hint as string,
    createdAt: row.created_at as string,
    lastUsedAt: (row.last_used_at as string | null) ?? null,
    expiresAt: (row.expires_at as string | null) ?? null,
    projects: (row.projects as string[] | null) ?? null,
  };
}

/** Validates and stores a new token for [user]; throws a user-facing Error for invalid input. */
export async function createApiToken(db: SQL, user: SessionUser, input: Record<string, unknown>): Promise<{ token: string; view: ApiTokenView }> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) throw new Error("Give the token a name of up to 80 characters");
  const days = input.expiresInDays ?? null;
  if (days !== null && (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 3650)) {
    throw new Error("A token expires after 1 to 3650 days, or never");
  }
  const projects = input.projects ?? null;
  // Never make a token for everything out of a mistake.
  if (projects !== null && (!Array.isArray(projects) || !projects.length || projects.length > 100 || projects.some(project => typeof project !== "string" || !slug.test(project)))) {
    throw new Error("Choose 1 to 100 apps, or leave them out for all");
  }
  const token = PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
  const [row] = await db`INSERT INTO api_tokens (id, token_hash, subject, name, hint, profile, expires_at, projects)
    VALUES (${randomBytes(9).toString("hex")}, ${hash(token)}, ${user.sub}, ${name}, ${`…${token.slice(-4)}`},
      ${JSON.stringify(user)}::text::jsonb, ${expiresAt}, ${projects && db.array(projects as string[], "TEXT")})
    RETURNING id, name, hint, created_at, last_used_at, expires_at, projects`;
  return { token, view: view(row) };
}

export async function listApiTokens(db: SQL, subject: string): Promise<ApiTokenView[]> {
  const rows = await db`SELECT id, name, hint, created_at, last_used_at, expires_at, projects FROM api_tokens
    WHERE subject = ${subject} ORDER BY created_at DESC` as Record<string, unknown>[];
  return rows.map(view);
}

export async function revokeApiToken(db: SQL, subject: string, id: string): Promise<boolean> {
  const rows = await db`DELETE FROM api_tokens WHERE id = ${id} AND subject = ${subject} RETURNING id`;
  return rows.length > 0;
}

/**
 * The user an API token acts for. Git access comes from that user's latest login, like scheduled
 * maintenance; without one, the profile saved with the token applies and has no Git access.
 */
export async function getTokenSession(request: Request, db: SQL | undefined): Promise<SessionRecord | undefined> {
  const token = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!db || !token?.startsWith(PREFIX)) return undefined;
  const [row] = await db`UPDATE api_tokens SET last_used_at = now()
    WHERE token_hash = ${hash(token)} AND (expires_at IS NULL OR expires_at > now())
    RETURNING subject, profile, projects`;
  if (!row) return undefined;
  const session = await latestSession(db, row.subject as string) ?? { id: "", user: row.profile as SessionUser };
  return row.projects ? { ...session, projects: row.projects as string[] } : session;
}

/**
 * Whether a token limited to [projects] may ask for [path]: its projects' texts, languages and agents. Not which repository they
 * come from, because that would read any repository its user can.
 */
export function withinProjects(projects: string[], path: string): boolean {
  const project = /^\/api\/projects\/([^/]+)\//.exec(path)?.[1];
  return project !== undefined && projects.includes(project);
}
