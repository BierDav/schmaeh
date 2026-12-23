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

export function normalizeCatalogJson(input: unknown, sourceLocale = "en"): Catalog | undefined {
  if (!record(input)) return undefined;
  if (input.v === 1 && record(input.entries) && typeof input.sourceLocale === "string") {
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
  const fetcher = options.fetcher ?? fetch;
  const parsedHost = validHost(options.host);
  if (!parsedHost) throw new Error("Invalid Git host URL");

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

  const headers: Record<string, string> = { "User-Agent": "schmaeh" };
  if (options.provider === "github") {
    headers.Accept = "application/vnd.github+json";
    if (token) headers.Authorization = `Bearer ${token}`;
  } else {
    headers.Accept = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const apiBase = options.provider === "github"
    ? (parsedHost.hostname === "github.com" ? "https://api.github.com" : `${parsedHost.origin}/api/v3`)
    : `${parsedHost.origin}/api/v1`;

  async function readRepoText(filePath: string): Promise<string | undefined> {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const fileUrl = `${apiBase}/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(options.branch)}`;
    const res = await fetcher(fileUrl, { headers });
    if (!res.ok) return undefined;
    const fileData = (await res.json()) as { content?: string; encoding?: string };
    if (!fileData.content) return undefined;
    return fileData.encoding === "base64"
      ? Buffer.from(fileData.content.replace(/\s+/g, ""), "base64").toString("utf8")
      : fileData.content;
  }

  // Fetch branch HEAD commit SHA
  let commit = "0".repeat(40);
  const branchUrl = `${apiBase}/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/branches/${encodeURIComponent(options.branch)}`;
  const branchRes = await fetcher(branchUrl, { headers }).catch(() => {
    throw new ProblemError("git_down", `Could not reach ${parsedHost.host}`);
  });
  if (branchRes.status >= 500) throw new ProblemError("git_down", `${parsedHost.host} answered HTTP ${branchRes.status}`);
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
    if (catalog) return { catalog, commit, path };
  }

  const hint = token ? "" : ". Schmäh has no working Git login for it: if the repository is private, sign in to Schmäh again or pass a Git token";
  const problem = branchRes.ok ? "git_file" : token ? "git_missing" : "git_login";
  throw new ProblemError(problem, `No catalog found in ${options.owner}/${options.repo} (${candidates.join(", ")})${hint}`);
}
