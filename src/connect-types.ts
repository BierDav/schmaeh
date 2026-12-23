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

export type AuthUser = {
  sub: string;
  name?: string;
  email?: string;
  username?: string;
  picture?: string;
  provider: string;
  linkedAccounts: Partial<Record<GitProvider, LinkedAccount>>;
};

export type AuthConfig = {
  enabled: boolean;
  providerId?: string;
  providerName?: string;
  issuer?: string;
  giteaUrl: string;
  user: AuthUser | null;
  /** The signed-in account's saved interface language. */
  uiLocale?: string;
};

export type GitRepo = {
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  description: string;
};
