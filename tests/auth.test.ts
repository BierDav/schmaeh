import { expect, test } from "bun:test";
import { createLoginRedirect, extractLinkedIdentities, oauthConfig } from "../server/auth";
import { listRepositories } from "../server/git";

test("oauthConfig resolves the Quickme Logto preset and generic OIDC providers", () => {
  const quickme = oauthConfig({
    OAUTH_PROVIDER: "quickme",
    OAUTH_CLIENT_ID: "schmaeh-app",
    OAUTH_CLIENT_SECRET: "secret-123",
  });
  expect(quickme).toBeDefined();
  expect(quickme?.id).toBe("quickme-logto");
  expect(quickme?.name).toBe("Quickme");
  expect(quickme?.issuer).toBe("https://auth.quickme.at/oidc");
  expect(quickme?.giteaUrl).toBe("https://gitea.quickme.at");
  expect(quickme?.scopes).toContain("identities");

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
          name: "David",
          email: "david@example.com",
          avatar: "https://avatars.githubusercontent.com/u/42",
          rawData: { login: "david-gh" },
        },
      },
      "quickme-gitea": {
        userId: "7",
        details: {
          id: "7",
          name: "David",
          rawData: { username: "david-gt" },
        },
      },
    },
  }, "https://gitea.quickme.at");

  expect(linked.github).toEqual({
    provider: "github",
    target: "github",
    userId: "42",
    username: "david-gh",
    name: "David",
    email: "david@example.com",
    avatar: "https://avatars.githubusercontent.com/u/42",
    host: "https://github.com",
  });
  expect(linked.gitea).toEqual({
    provider: "gitea",
    target: "quickme-gitea",
    userId: "7",
    username: "david-gt",
    name: "David",
    email: undefined,
    avatar: undefined,
    host: "https://gitea.quickme.at",
  });
});

test("listRepositories normalizes Gitea and GitHub repository payloads", async () => {
  const giteaRepos = await listRepositories({
    provider: "gitea",
    host: "https://gitea.quickme.at",
    username: "david",
    fetcher: (async (url: string) => {
      expect(url).toBe("https://gitea.quickme.at/api/v1/users/david/repos?limit=50");
      return Response.json([
        { full_name: "david/heller", name: "heller", owner: { username: "david" }, default_branch: "main", private: false, html_url: "https://gitea.quickme.at/david/heller", description: "Pilot" },
      ]);
    }) as unknown as typeof fetch,
  });
  expect(giteaRepos).toEqual([
    { fullName: "david/heller", owner: "david", name: "heller", defaultBranch: "main", isPrivate: false, htmlUrl: "https://gitea.quickme.at/david/heller", description: "Pilot" },
  ]);

  const githubRepos = await listRepositories({
    provider: "github",
    host: "https://github.com",
    username: "david",
    fetcher: (async (url: string) => {
      expect(url).toBe("https://api.github.com/users/david/repos?per_page=50&sort=updated");
      return Response.json([
        { full_name: "david/schmaeh", name: "schmaeh", owner: { login: "david" }, default_branch: "main", private: true, html_url: "https://github.com/david/schmaeh", description: "" },
      ]);
    }) as unknown as typeof fetch,
  });
  expect(githubRepos).toEqual([
    { fullName: "david/schmaeh", owner: "david", name: "schmaeh", defaultBranch: "main", isPrivate: true, htmlUrl: "https://github.com/david/schmaeh", description: "" },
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
