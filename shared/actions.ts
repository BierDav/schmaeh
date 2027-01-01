/**
 * Every operation Schmäh's server offers, in one place. The web UI can only call the server through
 * an entry here (src/live.ts; scripts/lint-actions.ts rejects anything else), and the CLI's commands
 * are generated from the same entries. So whatever the UI can do, `schmaeh <noun> <verb>` can too.
 *
 * To add a feature: add its action here, then use it with `callAction` in the UI.
 */
export type Param = {
  /** `list` is an array of strings, `json` any JSON value. */
  type: "string" | "number" | "boolean" | "list" | "json";
  help: string;
  required?: true;
  /** Sent as this request header instead of in the query (GET) or JSON body. */
  header?: string;
  /** Environment variable the CLI reads when the flag is missing. */
  env?: string;
};

export type ActionSpec = {
  help: string;
  method: "GET" | "PUT" | "POST" | "DELETE";
  /** `{name}` segments are required inputs, and the CLI command's positional arguments. */
  path: `/${string}`;
  params?: Record<string, Param>;
  /** The response is a server-sent event stream. */
  stream?: true;
  /** Why the CLI cannot offer this. Only for steps that need a browser session. */
  browserOnly?: string;
};

const gitToken = {
  type: "string", header: "X-Git-Token", env: "SCHMAEH_GIT_TOKEN",
  help: "Git access token, when the account's linked Git login is missing or expired",
} as const satisfies Param;

const presetVoice = {
  instructions: { type: "string", help: "Dialect and tone instructions for the agent" },
  glossary: { type: "json", help: 'Terms as {"source": "target"}; replaces the glossary' },
  samples: { type: "json", help: "JSON array of four examples in the order returned by `presets try`" },
} as const satisfies Record<string, Param>;

/** Names are `<noun>.<verb>`; the CLI command is `schmaeh <noun> <verb>`. */
export const actions = {
  "auth.status": { help: "Show the sign-in provider and who you are", method: "GET", path: "/api/auth/config" },
  "auth.login": { help: "Sign in", method: "GET", path: "/api/auth/login", browserOnly: "Signing in is a browser redirect. Use an API token instead." },
  "auth.logout": { help: "Sign out", method: "POST", path: "/api/auth/logout", browserOnly: "Ends the browser session only. Use `tokens revoke` for an API token." },

  "account.get": { help: "Show your profile, interface language and AI settings", method: "GET", path: "/api/account/settings" },
  "account.update": {
    help: "Change your account settings; omitted fields stay as they are", method: "PUT", path: "/api/account/settings",
    params: {
      uiLocale: { type: "string", help: "Interface language, e.g. de-AT" },
      aiBaseUrl: { type: "string", help: "Your AI proxy (HTTPS); empty for the server's. Changing it drops the saved key" },
      aiApiKey: { type: "string", help: "API key for your AI proxy; empty removes it. Pass @file or @- to keep it off the command line" },
      aiModel: { type: "string", help: "Model for your translation agents; empty for the server's" },
    },
  },
  "account.models": { help: "List the models your AI connection offers", method: "GET", path: "/api/account/models" },

  "tokens.list": { help: "List your API tokens", method: "GET", path: "/api/account/tokens" },
  "tokens.create": {
    help: "Create an API token", method: "POST", path: "/api/account/tokens",
    browserOnly: "A token must not be able to mint more tokens. Create one under Account settings.",
    params: {
      name: { type: "string", required: true, help: "What the token is for" },
      expiresInDays: { type: "number", help: "Days until it expires; never when omitted" },
      projects: { type: "list", help: "The only projects it may use, for CI for example; everything when omitted" },
    },
  },
  "tokens.revoke": { help: "Revoke an API token", method: "DELETE", path: "/api/account/tokens/{id}" },

  "workspace.get": { help: "Show every project and language with what needs attention, and what happened lately", method: "GET", path: "/api/workspace" },
  "workspace.set-aside": {
    help: "Put off an item of the report until there is more of it", method: "PUT", path: "/api/workspace/set-aside",
    params: {
      item: { type: "string", required: true, help: "The item, e.g. missing:my-app:de-AT" },
      amount: { type: "number", help: "How much there is of it now; omit to bring the item back" },
    },
  },
  "workspace.events": { help: "Stream live changes of all projects, one JSON object per line, until interrupted", method: "GET", path: "/api/workspace/events", stream: true },

  "texts.list": { help: "List every text in one language with who wrote it, whether a person has looked at it, and what looks odd", method: "GET", path: "/api/projects/{project}/texts/{locale}" },
  "texts.search": {
    help: "Find texts in all projects by what somebody saw in an app, with real values in it", method: "GET", path: "/api/texts/search",
    params: { query: { type: "string", required: true, help: "The sentence as it appeared, in any language" } },
  },
  "texts.check": {
    help: "Mark texts AI wrote as looked at", method: "PUT", path: "/api/projects/{project}/texts/{locale}/check",
    params: {
      keys: { type: "list", required: true, help: "Keys of the texts" },
      checked: { type: "boolean", help: "false takes the mark back (default: true)" },
    },
  },
  "texts.push": {
    help: "Publish one version of an app with its translations, all or nothing. What did not change is carried over, and texts you leave out are reported", method: "POST", path: "/api/projects/{project}/texts/{locale}/push",
    params: {
      catalog: { type: "json", required: true, help: "The v1 catalog of the version (docs/protocol.md)" },
      messages: { type: "json", help: 'New and changed translations as {"key": "text"}. They count as written by AI until a person has read them' },
      gitCommit: { type: "string", help: "Full commit hash the catalog was built from (required without --dry-run)" },
      dryRun: { type: "boolean", help: "Change nothing. Show what is missing with its context, what is wrong and what conflicts" },
      main: { type: "boolean", help: "This is the app's main version from now on. Without it, the catalog belongs to a branch" },
      replace: { type: "list", help: "Keys whose translation you may replace although a person wrote or read it, or the main version has the same text. The latter changes the main version at once, too" },
      allowMissing: { type: "boolean", help: "Publish although texts have no translation; they stay in the source language" },
    },
  },
  "texts.undo": {
    help: "Take back the last change of a text and publish", method: "POST", path: "/api/projects/{project}/texts/{locale}/undo",
    params: { key: { type: "string", required: true, help: "Key of the text" } },
  },
  "texts.history": {
    help: "Show earlier versions of a text", method: "GET", path: "/api/projects/{project}/texts/{locale}/history",
    params: { key: { type: "string", required: true, help: "Key of the text" } },
  },
  "texts.suggest": {
    help: "Ask AI for other wordings of a text; saves nothing", method: "POST", path: "/api/projects/{project}/texts/{locale}/suggest",
    params: {
      key: { type: "string", required: true, help: "Key of the text" },
      wish: { type: "string", help: "What they should be like, e.g. shorter" },
    },
  },

  "repos.list": {
    help: "List Git repositories you can connect", method: "GET", path: "/api/git/repos",
    params: {
      provider: { type: "string", required: true, help: "gitea or github" },
      host: { type: "string", help: "Git host URL" },
      owner: { type: "string", help: "User or organization" },
      gitToken,
    },
  },

  "projects.list": { help: "List connected projects", method: "GET", path: "/api/connections" },
  "projects.connect": {
    help: "Connect a repository, or change a connection; omitted fields stay as they are", method: "PUT", path: "/api/connections/{project}",
    params: {
      provider: { type: "string", help: "gitea or github (required for a new project)" },
      host: { type: "string", help: "Git host URL (required for a new project)" },
      owner: { type: "string", help: "Repository owner (required for a new project)" },
      repo: { type: "string", help: "Repository name (required for a new project)" },
      branch: { type: "string", help: "Branch to sync (default: main)" },
      catalogPath: { type: "string", help: "Catalog file in the repository; empty to detect it" },
      defaultChannel: { type: "string", help: "Channel to publish to (default: stable)" },
      defaultLocale: { type: "string", help: "Default target language (default: de-AT)" },
      linkedUsername: { type: "string", help: "Git username shown for the connection" },
    },
  },
  "projects.disconnect": { help: "Remove a repository connection; catalogs and translations stay", method: "DELETE", path: "/api/connections/{project}" },
  "projects.reconnect": { help: "Bring back a project that was disconnected, with the repository and settings it had", method: "POST", path: "/api/connections/{project}/reconnect" },
  "projects.sync": { help: "Import the current catalog from Git, and carry over and publish the translations of what did not change", method: "POST", path: "/api/connections/{project}/sync", params: { gitToken } },
  "projects.overview": { help: "Show connection, latest catalog, language progress, recent agents and unused keys", method: "GET", path: "/api/projects/{project}/overview" },
  "projects.latest": { help: "Show the digest of the latest catalog", method: "GET", path: "/api/projects/{project}/latest" },
  "projects.events": { help: "Stream live changes, one JSON object per line, until interrupted", method: "GET", path: "/api/projects/{project}/events", stream: true },
  "projects.cleanup": { help: "Delete stored translations of keys that neither the latest catalog nor a branch of the last 90 days has", method: "POST", path: "/api/projects/{project}/cleanup" },

  "icons.list": { help: "List the images in a project's repository, the likeliest icons first, with the one in use", method: "GET", path: "/api/projects/{project}/icons" },
  "icons.set": {
    help: "Choose a project's icon by its path in the repository", method: "PUT", path: "/api/projects/{project}/icons",
    params: { path: { type: "string", required: true, help: "Path of the image, e.g. public/icon.svg; empty lets Schmäh choose" } },
  },
  "icons.picture": {
    help: "Write a small WebP copy of an image in a project's repository to standard output", method: "GET", path: "/api/projects/{project}/icons/{blob}",
    params: { path: { type: "string", help: "Path of the image, unless it is the project's icon" } },
  },

  "languages.list": { help: "List a project's target languages", method: "GET", path: "/api/projects/{project}/locales" },
  "languages.set": {
    help: "Add or change a target language; omitted fields stay as they are. Starts an agent for missing translations",
    method: "PUT", path: "/api/projects/{project}/locales/{locale}",
    params: {
      name: { type: "string", help: "Display name" },
      parentLocale: { type: "string", help: "Language to fall back to, e.g. de-AT for de-AT-x-wien" },
      instructions: { type: "string", help: "Dialect and tone instructions for the agent" },
      glossary: { type: "json", help: 'Terms as {"source": "target"}; replaces the glossary' },
    },
  },
  "languages.describe": {
    help: "Change a language's name, instructions or glossary, or bring a removed one back, without starting an agent; omitted fields stay as they are",
    method: "PUT", path: "/api/projects/{project}/locales/{locale}/describe",
    params: {
      name: { type: "string", help: "Display name" },
      parentLocale: { type: "string", help: "Language to fall back to, e.g. de-AT for de-AT-x-wien" },
      instructions: { type: "string", help: "Dialect and tone instructions for the agent" },
      glossary: { type: "json", help: 'Terms as {"source": "target"}; replaces the glossary' },
    },
  },
  "languages.remove": { help: "Remove a target language; its translations stay, and `languages set` brings it back", method: "DELETE", path: "/api/projects/{project}/locales/{locale}" },
  "languages.translate": { help: "Start an agent that translates and publishes everything missing", method: "POST", path: "/api/projects/{project}/locales/{locale}/translate" },

  "languages.rewrite": { help: "Start an agent that writes AI's own texts again, after the voice changed; texts by people stay", method: "POST", path: "/api/projects/{project}/locales/{locale}/rewrite" },
  "languages.preview": {
    help: "Show real texts as a changed voice would say them; saves nothing. Omitted fields are the saved ones", method: "POST", path: "/api/projects/{project}/locales/{locale}/preview",
    params: {
      name: { type: "string", help: "Display name" },
      parentLocale: { type: "string", help: "Language it is based on" },
      instructions: { type: "string", help: "Dialect and tone instructions" },
      glossary: { type: "json", help: 'Terms as {"source": "target"}' },
      skip: { type: "number", help: "Show another part of the app: 1, 2, …" },
      focus: { type: "string", help: "Preview the screen containing this catalog key first" },
    },
  },

  "presets.list": {
    help: "List the voices to add a language with: built-in and workspace presets with examples", method: "GET", path: "/api/presets",
    params: { in: { type: "string", help: "Language of names and instructions: en or de (default: en)" } },
  },
  "presets.create": {
    help: "Create a workspace preset for use in any app", method: "POST", path: "/api/presets",
    params: {
      name: { type: "string", required: true, help: "What a language made from it is called" },
      locale: { type: "string", required: true, help: "Tag a language gets from it, e.g. de-AT or de-AT-x-oma" },
      ...presetVoice,
    },
  },
  "presets.update": {
    help: "Change a workspace preset. Existing languages keep their settings.", method: "PUT", path: "/api/presets/{preset}",
    params: {
      ifRevision: { type: "string", help: "Save only if the preset still has this revision" },
      name: { type: "string", help: "What a language made from it is called" },
      locale: { type: "string", help: "Tag a language gets from it, e.g. de-AT or de-AT-x-oma" },
      ...presetVoice,
    },
  },
  "presets.remove": { help: "Delete a workspace preset. Existing languages keep their settings.", method: "DELETE", path: "/api/presets/{preset}" },
  "presets.try": {
    help: "Let AI write the examples in a voice; saves nothing", method: "POST", path: "/api/presets/try",
    params: {
      name: { type: "string", required: true, help: "Name of the language or dialect" },
      locale: { type: "string", required: true, help: "Its tag, e.g. de-AT-x-oma" },
      instructions: { type: "string", help: "Dialect and tone instructions" },
      glossary: { type: "json", help: 'Terms as {"source": "target"}' },
    },
  },

  "maintenance.schedule": {
    help: "Change scheduled maintenance; omitted fields stay as they are", method: "PUT", path: "/api/projects/{project}/maintenance",
    params: {
      autoSyncEnabled: { type: "boolean", help: "Sync from Git on a schedule" },
      autoSyncIntervalMinutes: { type: "number", help: "Minutes between runs, 15 to 43200" },
      autoTranslateEnabled: { type: "boolean", help: "Also translate what is missing" },
    },
  },
  "maintenance.fetch": { help: "Fetch the texts now and carry over what did not change; AI writes the rest only if the project's settings say so", method: "POST", path: "/api/projects/{project}/maintenance/fetch" },
  "maintenance.run": { help: "Start a sync and translation of every language now", method: "POST", path: "/api/projects/{project}/maintenance/run" },

  "jobs.list": { help: "List translation agents, newest first", method: "GET", path: "/api/projects/{project}/jobs" },
  "jobs.get": { help: "Show one translation agent with its log", method: "GET", path: "/api/projects/{project}/jobs/{job}" },
  "jobs.undo": { help: "Take back everything an agent or a `texts push` changed, in every version that has it, and publish", method: "POST", path: "/api/projects/{project}/jobs/{job}/undo" },
  "jobs.cancel": { help: "Stop a running translation agent", method: "POST", path: "/api/projects/{project}/jobs/{job}/cancel" },

  "catalogs.import": {
    help: "Import a source catalog without Git, and carry over and publish the translations of what did not change", method: "POST", path: "/api/projects/{project}/catalogs",
    params: {
      gitCommit: { type: "string", required: true, help: "Full commit hash the catalog was built from" },
      catalog: { type: "json", required: true, help: "The v1 catalog (docs/protocol.md)" },
      branch: { type: "boolean", help: "It belongs to a branch: the project's latest texts stay as they are" },
    },
  },
  "catalogs.get": { help: "Show a source catalog", method: "GET", path: "/api/projects/{project}/catalogs/{catalog}" },
  "catalogs.publish": {
    help: "Publish a language's reviewed translations to any channel (saving already publishes to the default one)", method: "POST", path: "/api/projects/{project}/catalogs/{catalog}/publish/{locale}",
    params: {
      channel: { type: "string", required: true, help: "Release channel, e.g. stable" },
      inheritFrom: { type: "string", help: "Earlier catalog digest to carry unchanged translations over from" },
    },
  },

  "drafts.list": { help: "List a language's stored translations", method: "GET", path: "/api/projects/{project}/catalogs/{catalog}/drafts/{locale}" },
  "drafts.save": {
    help: "Save 1 to 2,000 translations and publish everything stored for the language", method: "PUT", path: "/api/projects/{project}/catalogs/{catalog}/drafts/{locale}",
    params: {
      messages: { type: "json", required: true, help: 'Translations as {"key": "text"}' },
      reviewed: { type: "boolean", help: "Whether they are approved (default: true)" },
    },
  },
  "drafts.generate": {
    help: "Draft 1 to 32 missing keys with AI; the language's next save or agent publishes them", method: "POST", path: "/api/projects/{project}/catalogs/{catalog}/generate/{locale}",
    params: { keys: { type: "list", required: true, help: "Catalog keys" } },
  },

  "delivery.languages": { help: "Show a project's public language list", method: "GET", path: "/v1/projects/{project}/locales" },
  "delivery.release": { help: "Show what a channel serves for a catalog", method: "GET", path: "/v1/projects/{project}/channels/{channel}/catalogs/{catalog}/release.json" },
  "delivery.bundle": { help: "Show a published bundle", method: "GET", path: "/v1/projects/{project}/channels/{channel}/catalogs/{catalog}/locales/{locale}/{bundle}.json" },
  "delivery.snapshot": {
    help: "Show the published translations for a build to ship; the server does not need to know its catalog yet", method: "POST", path: "/v1/projects/{project}/channels/{channel}/snapshot",
    params: { catalog: { type: "json", required: true, help: "The v1 catalog of the build (docs/protocol.md)" } },
  },

  "server.health": { help: "Check the server and its database", method: "GET", path: "/api/health" },
} as const satisfies Record<`${string}.${string}`, ActionSpec>;

export type ActionName = keyof typeof actions;

type Value<T extends Param["type"]> =
  T extends "string" ? string : T extends "number" ? number : T extends "boolean" ? boolean : T extends "list" ? string[] : unknown;
type PathInput<P extends string> = P extends `${string}{${infer Name}}${infer Rest}` ? { [K in Name]: string } & PathInput<Rest> : unknown;
type ParamsOf<N extends ActionName> = (typeof actions)[N] extends { params: infer P extends Record<string, Param> } ? P : {};
type ParamInput<P extends Record<string, Param>> =
  { -readonly [K in keyof P as P[K] extends { required: true } ? K : never]: Value<P[K]["type"]> } &
  { -readonly [K in keyof P as P[K] extends { required: true } ? never : K]?: Value<P[K]["type"]> | undefined };

export type ActionInput<N extends ActionName> = PathInput<(typeof actions)[N]["path"]> & ParamInput<ParamsOf<N>>;
/** The input may be left out when nothing in it is required. */
export type ActionArgs<N extends ActionName> = {} extends ActionInput<N> ? [input?: ActionInput<N>] : [input: ActionInput<N>];

export function pathParams(path: string): string[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1]!);
}

/** The HTTP request for an action. `path` includes the query string. */
export function actionRequest(name: ActionName, input: Record<string, unknown> = {}) {
  const spec: ActionSpec = actions[name];
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  const body: Record<string, unknown> = {};
  for (const [key, param] of Object.entries(spec.params ?? {})) {
    const value = input[key];
    if (value === undefined) continue;
    if (param.header) headers[param.header] = String(value);
    else if (spec.method === "GET") query.set(key, String(value));
    else body[key] = value;
  }
  const hasBody = Object.values(spec.params ?? {}).some(param => !param.header) && spec.method !== "GET";
  if (hasBody) headers["Content-Type"] = "application/json";
  const path = spec.path.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(input[key])));
  return {
    method: spec.method,
    path: query.size ? `${path}?${query}` : path,
    headers,
    body: hasBody ? JSON.stringify(body) : undefined,
  };
}
