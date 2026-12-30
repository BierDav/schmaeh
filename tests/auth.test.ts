import { expect, test } from "bun:test";
import { createLoginRedirect, extractLinkedIdentities, oauthConfig } from "../server/auth";
import { listRepositories } from "../server/git";

test("oauthConfig resolves only explicitly configured services", () => {
  const configured = oauthConfig({
    OAUTH_ISSUER: "https://id.example.org/oidc",
    GITEA_URL: "https://git.example.org/",
    OAUTH_CLIENT_ID: "schmaeh-app",
    OAUTH_CLIENT_SECRET: "secret-123",
  });
  expect(configured).toBeDefined();
  expect(configured?.id).toBe("oidc");
  expect(configured?.name).toBe("OAuth");
  expect(configured?.issuer).toBe("https://id.example.org/oidc");
  expect(configured?.giteaUrl).toBe("https://git.example.org");
  expect(configured?.scopes).toContain("identities");

  const generic = oauthConfig({
    OAUTH_ISSUER: "https://id.example.com/oidc/",
    OAUTH_CLIENT_ID: "client-1",
    OAUTH_PROVIDER_NAME: "ExampleID",
    OAUTH_SCOPES: "openid email",
  });
  expect(generic?.id).toBe("oidc");
  expect(generic?.name).toBe("ExampleID");
  expect(generic?.issuer).toBe("https://id.example.com/oidc");
  expect(generic?.scopes).toEqual(["openid", "email"]);

  expect(generic?.giteaUrl).toBe("");
  expect(extractLinkedIdentities({ identities: { gitea: { userId: "1" } } })).toEqual({});
  expect(oauthConfig({ OAUTH_CLIENT_ID: "only-client" })).toBeUndefined();
  expect(oauthConfig({})).toBeUndefined();
});

test("extractLinkedIdentities parses GitHub and Gitea identities from Logto userinfo", () => {
  const linked = extractLinkedIdentities({
    sub: "user_123",
    identities: {
      github: {
        userId: "42",
        details: {
          id: "42",
          name: "Casey",
          email: "casey@example.com",
          avatar: "https://avatars.githubusercontent.com/u/42",
          rawData: { login: "casey-gh" },
        },
      },
      "example-gitea": {
        userId: "7",
        details: {
          id: "7",
          name: "Casey",
          rawData: { username: "casey-gt" },
        },
      },
    },
  }, "https://git.example.org");

  expect(linked.github).toEqual({
    provider: "github",
    target: "github",
    userId: "42",
    username: "casey-gh",
    name: "Casey",
    email: "casey@example.com",
    avatar: "https://avatars.githubusercontent.com/u/42",
    host: "https://github.com",
  });
  expect(linked.gitea).toEqual({
    provider: "gitea",
    target: "example-gitea",
    userId: "7",
    username: "casey-gt",
    name: "Casey",
    email: undefined,
    avatar: undefined,
    host: "https://git.example.org",
  });
});

test("listRepositories normalizes Gitea and GitHub repository payloads", async () => {
  const giteaRepos = await listRepositories({
    provider: "gitea",
    host: "https://git.example.org",
    username: "casey",
    fetcher: (async (url: string) => {
      expect(url).toBe("https://git.example.org/api/v1/users/casey/repos?limit=50");
      return Response.json([
        { full_name: "casey/heller", name: "heller", owner: { username: "casey" }, default_branch: "main", private: false, html_url: "https://git.example.org/casey/heller", description: "Pilot" },
      ]);
    }) as unknown as typeof fetch,
  });
  expect(giteaRepos).toEqual([
    { fullName: "casey/heller", owner: "casey", name: "heller", defaultBranch: "main", isPrivate: false, htmlUrl: "https://git.example.org/casey/heller", description: "Pilot" },
  ]);

  const githubRepos = await listRepositories({
    provider: "github",
    host: "https://github.com",
    username: "casey",
    fetcher: (async (url: string) => {
      expect(url).toBe("https://api.github.com/users/casey/repos?per_page=50&sort=updated");
      return Response.json([
        { full_name: "casey/schmaeh", name: "schmaeh", owner: { login: "casey" }, default_branch: "main", private: true, html_url: "https://github.com/casey/schmaeh", description: "" },
      ]);
    }) as unknown as typeof fetch,
  });
  expect(githubRepos).toEqual([
    { fullName: "casey/schmaeh", owner: "casey", name: "schmaeh", defaultBranch: "main", isPrivate: true, htmlUrl: "https://github.com/casey/schmaeh", description: "" },
  ]);
});

test("signing in asks for a login that lasts, which providers grant only with consent", async () => {
  const fetcher = (async () => Response.json({
    authorization_endpoint: "https://lasting.example/auth", token_endpoint: "https://lasting.example/token", userinfo_endpoint: "https://lasting.example/me",
  })) as unknown as typeof fetch;
  const login = async (scopes?: string) => {
    const config = oauthConfig({ OAUTH_ISSUER: "https://lasting.example", OAUTH_CLIENT_ID: "x", OAUTH_SCOPES: scopes })!;
    const response = await createLoginRedirect(new Request("https://schmaeh.test/api/auth/login"), config, fetcher);
    return new URL(response.headers.get("Location")!).searchParams;
  };
  const lasting = await login();
  expect(lasting.get("scope")!.split(" ")).toContain("offline_access");
  expect(lasting.get("prompt")).toBe("consent");
  expect((await login("openid")).get("prompt")).toBeNull();
});
