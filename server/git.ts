import type { GitProvider } from "./auth";
import { extractTypeScriptCatalog } from "./extract";
import { ProblemError } from "./problems";
import { placeholders, record, safePart, wellFormed, type Catalog } from "../packages/client/src/protocol";

export type GitRepo = {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  description: string;
};

function validHost(host: string): URL | undefined {
  try {
    const parsed = new URL(host);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/** Asks a Git host for its list of repositories and says why it can't be had. */
async function readList(fetcher: typeof fetch, url: string, headers: Record<string, string>, name: string): Promise<Record<string, unknown>[]> {
  const response = await fetcher(url, { headers }).catch(() => { throw new ProblemError("git_down", `Could not reach ${new URL(url).host}`); });
  if (!response.ok) {
    const problem = response.status === 401 || response.status === 403 ? "git_login" : response.status >= 500 ? "git_down" : "git_missing";
    throw new ProblemError(problem, `${name} API error (${response.status})`);
  }
  return await response.json() as Record<string, unknown>[];
}

export async function listRepositories(options: {
  provider: GitProvider;
  host: string;
  username?: string;
  token?: string;
  fetcher?: typeof fetch;
}): Promise<GitRepo[]> {
  const fetcher = options.fetcher ?? fetch;
  const parsedHost = validHost(options.host);
  if (!parsedHost) throw new Error("Invalid Git host URL");

  const token = options.token?.trim();
  const username = options.username?.trim();
  if (!token && !username) throw new Error("Provide a linked username or access token to list repositories");

  if (options.provider === "github") {
    const apiBase = parsedHost.hostname === "github.com" ? "https://api.github.com" : `${parsedHost.origin}/api/v3`;
    const endpoint = token
      ? `${apiBase}/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator,organization_member`
      : `${apiBase}/users/${encodeURIComponent(username!)}/repos?per_page=50&sort=updated`;
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "schmaeh",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const items = await readList(fetcher, endpoint, headers, "GitHub");
    return items.map(item => {
      const ownerObj = item.owner as Record<string, unknown> | undefined;
      const owner = typeof ownerObj?.login === "string" ? ownerObj.login : String(item.full_name ?? "").split("/")[0] ?? "";
      const name = typeof item.name === "string" ? item.name : "";
      return {
        fullName: typeof item.full_name === "string" ? item.full_name : `${owner}/${name}`,
        owner,
        name,
        defaultBranch: typeof item.default_branch === "string" && item.default_branch ? item.default_branch : "main",
        isPrivate: Boolean(item.private),
        htmlUrl: typeof item.html_url === "string" ? item.html_url : `${parsedHost.origin}/${owner}/${name}`,
        description: typeof item.description === "string" ? item.description : "",
      };
    });
  }

  // Gitea
  const endpoint = token
    ? `${parsedHost.origin}/api/v1/user/repos?limit=50`
    : `${parsedHost.origin}/api/v1/users/${encodeURIComponent(username!)}/repos?limit=50`;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "schmaeh",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const items = await readList(fetcher, endpoint, headers, "Gitea");
  return items.map(item => {
    const ownerObj = item.owner as Record<string, unknown> | undefined;
    const owner = typeof ownerObj?.login === "string"
      ? ownerObj.login
      : typeof ownerObj?.username === "string"
        ? ownerObj.username
        : String(item.full_name ?? "").split("/")[0] ?? "";
    const name = typeof item.name === "string" ? item.name : "";
    return {
      fullName: typeof item.full_name === "string" ? item.full_name : `${owner}/${name}`,
      owner,
      name,
      defaultBranch: typeof item.default_branch === "string" && item.default_branch ? item.default_branch : "main",
      isPrivate: Boolean(item.private),
      htmlUrl: typeof item.html_url === "string" ? item.html_url : `${parsedHost.origin}/${owner}/${name}`,
      description: typeof item.description === "string" ? item.description : "",
    };
  });
}

/** A repository, and a login for it if there is one. */
export type RepoAccess = { provider: GitProvider; host: string; owner: string; repo: string; token?: string; fetcher?: typeof fetch };

/** Reads from the API of a repository's host. GitHub and Gitea agree on everything we ask for. */
function repoApi({ provider, host, owner, repo, token, fetcher = fetch }: RepoAccess) {
  const parsed = validHost(host);
  if (!parsed) throw new Error("Invalid Git host URL");
  const base = provider === "gitea" ? `${parsed.origin}/api/v1` : parsed.hostname === "github.com" ? "https://api.github.com" : `${parsed.origin}/api/v3`;
  const headers: Record<string, string> = { "User-Agent": "schmaeh", Accept: provider === "github" ? "application/vnd.github+json" : "application/json" };
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  return { host: parsed.host, get: (path: string) => fetcher(`${base}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${path}`, { headers }) };
}

async function readRepo(access: RepoAccess, path: string): Promise<Record<string, unknown>> {
  const { host, get } = repoApi(access);
  const response = await get(path).catch(() => { throw new ProblemError("git_down", `Could not reach ${host}`); });
  if (response.ok) return await response.json() as Record<string, unknown>;
  throw new ProblemError(response.status >= 500 ? "git_down" : access.token ? "git_missing" : "git_login", `${host} answered HTTP ${response.status}`);
}

export type GitFile = { path: string; blob: string; size: number };

/** Every file of a branch. `blob` is the hash of what is in it. */
export async function listRepoFiles(access: RepoAccess, branch: string): Promise<GitFile[]> {
  const files: GitFile[] = [];
  // Gitea answers in pages, GitHub with everything at once.
  for (let page = 1; page <= 50; page++) {
    const answer = await readRepo(access, `git/trees/${encodeURIComponent(branch)}?recursive=1${access.provider === "gitea" ? `&per_page=1000&page=${page}` : ""}`);
    const tree = Array.isArray(answer.tree) ? answer.tree as Record<string, unknown>[] : [];
    for (const { type, path, sha, size } of tree) if (type === "blob" && typeof path === "string" && typeof sha === "string") files.push({ path, blob: sha, size: Number(size ?? 0) });
    if (access.provider !== "gitea" || !answer.truncated || !tree.length) break;
  }
  return files;
}

export async function readRepoBlob(access: RepoAccess, blob: string, largest = Infinity): Promise<Uint8Array> {
  const { content, size } = await readRepo(access, `git/blobs/${encodeURIComponent(blob)}`);
  if (typeof content !== "string" || Number(size ?? 0) > largest) throw new ProblemError("git_missing", "Cannot read this file");
  return Buffer.from(content, "base64");
}

function flattenDictionary(obj: Record<string, unknown>, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    if (!safePart(k)) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string" && wellFormed(v) && !v.includes("\0") && v.length <= 16_384) {
      out[key] = v;
    } else if (record(v)) {
      flattenDictionary(v, key, out);
    }
  }
  return out;
}

export const isUsageNote = (note: unknown): note is string =>
  typeof note === "string" && note.length <= 500 && Boolean(note.trim()) && !note.includes("\0") && wellFormed(note);

export function normalizeCatalogJson(input: unknown, sourceLocale = "en"): Catalog | undefined {
  if (!record(input)) return undefined;
  if (input.v === 1 && record(input.entries) && typeof input.sourceLocale === "string") {
    for (const entry of Object.values(input.entries)) {
      if (record(entry) && "context" in entry && (entry.kind === "local" || !isUsageNote(entry.context))) return;
    }
    return input as unknown as Catalog;
  }
  const flat = flattenDictionary(input);
  const pairs = Object.entries(flat);
  if (!pairs.length) return undefined;
  const entries: Catalog["entries"] = Object.create(null);
  for (const [key, source] of pairs) {
    const hasArgs = placeholders(source).length > 0;
    entries[key] = { kind: hasArgs ? "template" : "text", source };
  }
  return { v: 1, sourceLocale, entries };
}

export async function fetchRepoCatalog(options: {
  provider: GitProvider;
  host: string;
  owner: string;
  repo: string;
  branch: string;
  catalogPath?: string;
  token?: string;
  fetcher?: typeof fetch;
}): Promise<{ catalog: Catalog; commit: string; path: string }> {
  const { host, get } = repoApi(options);
  const token = options.token?.trim();
  const candidates = options.catalogPath?.trim()
    ? [options.catalogPath.trim().replace(/^\/+/, "")]
    : [
        "catalog.json",
        "src/i18n/en/index.ts",
        "src/i18n/en.ts",
        "src/i18n/en.json",
        "src/i18n/catalog.json",
        "locales/en.json",
        "i18n/en.json",
      ];

  async function readRepoText(filePath: string, optionalNote = false): Promise<string | undefined> {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const res = await get(`contents/${encodedPath}?ref=${encodeURIComponent(options.branch)}`);
    if (optionalNote && !res.ok && res.status !== 404) throw new ProblemError("git_down", `${host} answered HTTP ${res.status} for translation notes`);
    if (!res.ok) return undefined;
    const fileData = (await res.json()) as { content?: string; encoding?: string };
    if (!fileData.content) return undefined;
    return fileData.encoding === "base64"
      ? Buffer.from(fileData.content.replace(/\s+/g, ""), "base64").toString("utf8")
      : fileData.content;
  }

  // Fetch branch HEAD commit SHA
  let commit = "0".repeat(40);
  const branchRes = await get(`branches/${encodeURIComponent(options.branch)}`).catch(() => { throw new ProblemError("git_down", `Could not reach ${host}`); });
  if (branchRes.status >= 500) throw new ProblemError("git_down", `${host} answered HTTP ${branchRes.status}`);
  if (branchRes.ok) {
    const branchData = (await branchRes.json()) as { commit?: { sha?: string; id?: string } };
    const sha = branchData.commit?.sha ?? branchData.commit?.id;
    if (sha && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) commit = sha;
  }

  for (const path of candidates) {
    if (path.endsWith(".ts")) {
      const catalog = await extractTypeScriptCatalog(path, readRepoText);
      if (catalog) return { catalog, commit, path };
      continue;
    }
    const rawText = await readRepoText(path);
    if (!rawText) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(rawText); } catch { continue; }
    const catalog = normalizeCatalogJson(parsed);
    if (!catalog) continue;
    // A flat dictionary ships with the app, so keep translator notes in a sibling file.
    if (path.endsWith(".json") && record(parsed) && parsed.v !== 1) {
      const notes = await readRepoText(path.slice(0, -5) + ".context.json", true);
      if (notes) {
        let usage: unknown;
        try { usage = JSON.parse(notes); } catch { throw new ProblemError("git_file", "Invalid translation notes file"); }
        if (!record(usage)) throw new ProblemError("git_file", "Expected a dictionary of translation notes");
        for (const [key, entry] of Object.entries(catalog.entries)) {
          if (entry.kind !== "local" && Object.hasOwn(usage, key)) {
            const note = usage[key];
            if (!isUsageNote(note)) throw new ProblemError("git_file", "Each translation note must be a text of up to 500 characters");
            entry.context = note;
          }
        }
      }
    }
    return { catalog, commit, path };
  }

  const hint = token ? "" : ". Schmäh has no working Git login for it: if the repository is private, sign in to Schmäh again or pass a Git token";
  const problem = branchRes.ok ? "git_file" : token ? "git_missing" : "git_login";
  throw new ProblemError(problem, `No catalog found in ${options.owner}/${options.repo} (${candidates.join(", ")})${hint}`);
}
