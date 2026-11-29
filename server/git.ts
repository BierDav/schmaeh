import type { GitProvider } from "./auth";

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

    const res = await fetcher(endpoint, { headers });
    if (!res.ok) throw new Error(`GitHub API error (${res.status})`);
    const items = (await res.json()) as Array<Record<string, unknown>>;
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

  const res = await fetcher(endpoint, { headers });
  if (!res.ok) throw new Error(`Gitea API error (${res.status})`);
  const items = (await res.json()) as Array<Record<string, unknown>>;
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
