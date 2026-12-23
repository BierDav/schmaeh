import { actionRequest, actions, pathParams, type ActionName, type ActionSpec, type Param } from "../shared/actions";

declare const SCHMAEH_CLI_VERSION: string | undefined;

/** Wrong usage (exit code 2), as opposed to a failed request (exit code 1). */
class UsageError extends Error {}

export type Io = {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Reads a file, or standard input for "-". */
  read(path: string): Promise<string>;
  out(line: string): void;
  /** Writes a file, such as a picture, to standard output. */
  raw(bytes: Uint8Array): void;
  err(line: string): void;
};

type Command = { usage: string; help: string; positionals: string[]; params: Record<string, Param> };

const all = Object.entries(actions) as [ActionName, ActionSpec][];
const flag = (name: string) => `--${name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;

/** Commands that combine actions. Everything else comes from shared/actions.ts. */
const extras = {
  "translations.list": {
    help: "List source texts with their translations in one language",
    positionals: ["project", "locale"],
    params: {
      missing: { type: "boolean", help: "Only untranslated keys" },
      search: { type: "string", help: "Only keys or source texts that contain this" },
      catalog: { type: "string", help: "Catalog digest (default: latest)" },
    },
  },
  "jobs.wait": {
    help: "Wait until the project's sync and translation agents are done; fails if the last run failed",
    positionals: ["project"],
    params: { timeout: { type: "number", help: "Seconds to wait (default: 1800)" } },
  },
} as const satisfies Record<string, Omit<Command, "usage">>;
type ExtraName = keyof typeof extras;

export function command(name: string): Command | undefined {
  const spec: ActionSpec | undefined = Object.hasOwn(actions, name) ? actions[name as ActionName] : undefined;
  const found: Omit<Command, "usage"> | undefined = spec
    ? { help: spec.help, positionals: pathParams(spec.path), params: spec.params ?? {} }
    : Object.hasOwn(extras, name) ? extras[name as ExtraName] : undefined;
  if (!found) return undefined;
  const required = Object.entries(found.params).filter(([, param]) => param.required).map(([key]) => ` ${flag(key)} <${key}>`);
  return { ...found, usage: `schmaeh ${name.replace(".", " ")}${found.positionals.map(p => ` <${p}>`).join("")}${required.join("")}` };
}

const intro = `Do everything Schmäh's web UI can from the command line.

Usage: schmaeh <noun> <verb> [arguments] [--flags]

Results are JSON on stdout. Errors go to stderr: exit code 1 for a failed request, 2 for wrong usage.
A <catalog> may be "latest". A flag value @file reads a file, @- reads stdin, @@ is a literal @.

Environment:
  SCHMAEH_URL         Server, e.g. https://schmaeh.example.com
  SCHMAEH_TOKEN       API token from Account settings, or
  SCHMAEH_TOKEN_FILE  a file that contains it

Commands (\`schmaeh <noun> <verb> --help\` shows the flags):`;

function overview(noun?: string): string {
  const names = [...all.filter(([, spec]) => !spec.browserOnly).map(([name]) => name as string), ...Object.keys(extras)]
    .filter(name => !noun || name.startsWith(`${noun}.`)).sort();
  const rows = names.map(name => command(name)!);
  const lines = rows.map(row => `  ${row.usage.slice("schmaeh ".length)}\n      ${row.help}`);
  if (noun) return lines.join("\n");
  const browser = all.filter(([, spec]) => spec.browserOnly).map(([name, spec]) => `  ${name.replace(".", " ")}: ${spec.browserOnly}`);
  return [intro, ...lines, "", "Only in the browser:", ...browser].join("\n");
}

function details(cmd: Command): string {
  const flags = Object.entries(cmd.params).map(([key, param]) =>
    `  ${flag(key)}${param.type === "boolean" ? "" : ` <${param.type}>`}\n      ${param.help}${param.required ? " (required)" : ""}${param.env ? ` [$${param.env}]` : ""}`);
  return [`${cmd.help}\n\nUsage: ${cmd.usage}${flags.length ? " [--flags]\n\nFlags:" : ""}`, ...flags].join("\n");
}

async function convert(name: string, param: Param, raw: string, io: Io): Promise<unknown> {
  let text = raw;
  if (raw.startsWith("@@")) text = raw.slice(1);
  else if (raw.startsWith("@")) text = (await io.read(raw.slice(1))).replace(/\r?\n$/, "");
  switch (param.type) {
    case "string": return text;
    case "list": return text.split(/[\s,]+/).filter(Boolean);
    case "number": {
      const value = Number(text);
      if (!text.trim() || !Number.isFinite(value)) throw new UsageError(`${flag(name)} needs a number`);
      return value;
    }
    case "boolean":
      if (text !== "true" && text !== "false") throw new UsageError(`${flag(name)} is true or false`);
      return text === "true";
    case "json":
      try { return JSON.parse(text); } catch { throw new UsageError(`${flag(name)} needs valid JSON`); }
  }
}

async function parseInput(cmd: Command, args: string[], io: Io): Promise<Record<string, unknown>> {
  const input: Record<string, unknown> = {};
  const positionals: string[] = [];
  const byFlag = new Map(Object.keys(cmd.params).map(key => [flag(key), key]));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) { positionals.push(arg); continue; }
    const eq = arg.indexOf("=");
    const name = eq < 0 ? arg : arg.slice(0, eq);
    const negated = eq < 0 && name.startsWith("--no-") ? byFlag.get(`--${name.slice(5)}`) : undefined;
    if (negated && cmd.params[negated]!.type === "boolean") { input[negated] = false; continue; }
    const key = byFlag.get(name);
    if (!key) throw new UsageError(`Unknown flag ${name}`);
    const param = cmd.params[key]!;
    if (eq < 0 && param.type === "boolean") { input[key] = true; continue; }
    const raw = eq < 0 ? args[++i] : arg.slice(eq + 1);
    if (raw === undefined) throw new UsageError(`${name} needs a value`);
    input[key] = await convert(key, param, raw, io);
  }
  if (positionals.length !== cmd.positionals.length || positionals.some(value => !value)) {
    throw new UsageError(`Expected ${cmd.positionals.map(p => `<${p}>`).join(" ") || "no arguments"}`);
  }
  cmd.positionals.forEach((key, i) => { input[key] = positionals[i]; });
  for (const [key, param] of Object.entries(cmd.params)) {
    if (input[key] === undefined && param.env && io.env[param.env]) input[key] = io.env[param.env];
    if (input[key] === undefined && param.required) throw new UsageError(`${flag(key)} is required`);
  }
  return input;
}

async function connect(io: Io) {
  const raw = io.env.SCHMAEH_URL?.trim();
  if (!raw) throw new UsageError("Set SCHMAEH_URL to your Schmäh server");
  let base: URL;
  try { base = new URL(raw); } catch { throw new UsageError("SCHMAEH_URL is not a valid URL"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) throw new UsageError("SCHMAEH_URL must use HTTPS");
  const file = io.env.SCHMAEH_TOKEN_FILE;
  const token = io.env.SCHMAEH_TOKEN?.trim() || (file ? (await io.read(file)).trim() : "");

  async function send(name: ActionName, input: Record<string, unknown>): Promise<Response> {
    const { path, headers, method, body } = actionRequest(name, input);
    const { stream }: ActionSpec = actions[name];
    const response = await io.fetch(new URL(path, base), {
      method, body, redirect: "error",
      headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: stream ? undefined : AbortSignal.timeout(120_000),
    });
    if (response.ok) return response;
    const failure = await response.json().catch(() => undefined) as { error?: string } | undefined;
    const hint = response.status === 401 ? (token ? " (the API token is invalid, expired or revoked)" : " (set SCHMAEH_TOKEN or SCHMAEH_TOKEN_FILE)") : "";
    throw new Error(`${failure?.error ?? "Request failed"} [${response.status}]${hint}`);
  }
  return { send, call: async (name: ActionName, input: Record<string, unknown>): Promise<any> => (await send(name, input)).json() };
}
type Server = Awaited<ReturnType<typeof connect>>;

async function printEvents(response: Response, io: Io) {
  let pending = "";
  const decoder = new TextDecoder();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop()!;
    for (const line of lines) if (line.startsWith("data: ")) io.out(line.slice(6));
  }
}

const extraCommands: Record<ExtraName, (server: Server, input: any) => Promise<unknown>> = {
  async "translations.list"(server, { project, locale, catalog, missing, search }) {
    const at = { project, locale, catalog };
    const [source, { drafts }] = await Promise.all([server.call("catalogs.get", at), server.call("drafts.list", at)]);
    const saved = new Map<string, { value: string; reviewed: boolean }>(drafts.map((draft: { key: string }) => [draft.key, draft]));
    const query = search?.toLowerCase();
    const translations = Object.entries<{ kind: string; source: string }>(source.entries)
      .filter(([key, entry]) => entry.kind !== "local" && !(missing && saved.has(key)) &&
        (!query || key.toLowerCase().includes(query) || entry.source.toLowerCase().includes(query)))
      .map(([key, entry]) => ({ key, ...entry, value: saved.get(key)?.value ?? null, reviewed: saved.get(key)?.reviewed ?? false }));
    return { catalog, sourceLocale: source.sourceLocale, locale, translations };
  },
  async "jobs.wait"(server, { project, timeout = 1800 }) {
    const deadline = Date.now() + timeout * 1000;
    for (;;) {
      // Waiting first gives an agent that was only just requested time to appear.
      await Bun.sleep(2000);
      const [{ connection }, { jobs }] = await Promise.all([server.call("projects.overview", { project }), server.call("jobs.list", { project })]);
      if (connection.last_maintenance_status !== "running" && !jobs.some((job: { status: string }) => job.status === "running")) {
        if (connection.last_maintenance_status === "error") throw new Error(connection.last_maintenance_summary ?? "The last run failed");
        return { status: connection.last_maintenance_status, summary: connection.last_maintenance_summary };
      }
      if (Date.now() > deadline) throw new Error(`Still running after ${timeout} seconds`);
    }
  },
};

export async function main(args: string[], io: Io): Promise<number> {
  try {
    const wantsHelp = args.includes("--help") || args.includes("-h");
    const [noun, verb, ...rest] = args.filter(arg => arg !== "--help" && arg !== "-h");
    if (noun === "--version") { io.out(typeof SCHMAEH_CLI_VERSION === "string" ? SCHMAEH_CLI_VERSION : "dev"); return 0; }
    if (!noun || noun === "help") { io.out(overview()); return 0; }
    if (!verb) {
      const text = overview(noun);
      if (!text) throw new UsageError(`Unknown command "${noun}"; see schmaeh --help`);
      io.out(text);
      return 0;
    }
    const name = `${noun}.${verb}`;
    const cmd = command(name);
    if (!cmd) throw new UsageError(`Unknown command "${noun} ${verb}"; see schmaeh --help`);
    const spec: ActionSpec | undefined = name in extras ? undefined : actions[name as ActionName];
    if (spec?.browserOnly) throw new UsageError(spec.browserOnly);
    if (wantsHelp) { io.out(details(cmd)); return 0; }

    const input = await parseInput(cmd, rest, io).catch(err => {
      throw err instanceof UsageError ? new UsageError(`${err.message}\nUsage: ${cmd.usage}`) : err;
    });
    const server = await connect(io);
    const takesCatalog = cmd.positionals.includes("catalog") || name === "translations.list";
    if (takesCatalog && (input.catalog ?? "latest") === "latest") {
      input.catalog = (await server.call("projects.latest", { project: input.project })).catalog;
    }
    if (spec?.stream) await printEvents(await server.send(name as ActionName, input), io);
    else if (!spec) io.out(JSON.stringify(await extraCommands[name as ExtraName](server, input), null, 2));
    else {
      const response = await server.send(name as ActionName, input);
      if (response.headers.get("Content-Type")?.startsWith("image/")) io.raw(await response.bytes());
      else io.out(JSON.stringify(await response.json(), null, 2));
    }
    return 0;
  } catch (err) {
    io.err(`schmaeh: ${err instanceof Error ? err.message : err}`);
    return err instanceof UsageError ? 2 : 1;
  }
}

if (import.meta.main) {
  // No top-level await: the bytecode build does not support it.
  void main(process.argv.slice(2), {
    env: process.env,
    fetch,
    read: path => (path === "-" ? Bun.stdin : Bun.file(path)).text(),
    out: line => process.stdout.write(`${line}\n`),
    raw: bytes => process.stdout.write(bytes),
    err: line => process.stderr.write(`${line}\n`),
  }).then(code => { process.exitCode = code; });
}
