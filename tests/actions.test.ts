import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { command, main } from "../cli/schmaeh";
import { lintSource } from "../scripts/lint-actions";
import { createApi } from "../server/api";
import { actionRequest, actions, pathParams, type ActionName, type ActionSpec } from "../shared/actions";

const all = Object.entries(actions) as [ActionName, ActionSpec][];
const digest = "a".repeat(64);
const samples = { string: "text", number: 5, boolean: false, list: ["a.b", "c"], json: { "a.b": "c" } };

/** A value for every input of an action. */
function sampleInput(spec: ActionSpec): Record<string, unknown> {
  return {
    ...Object.fromEntries(pathParams(spec.path).map(key => [key, key === "catalog" || key === "bundle" ? digest : key === "locale" ? "de-AT" : "demo"])),
    ...Object.fromEntries(Object.entries(spec.params ?? {}).map(([key, param]) => [key, samples[param.type]])),
  };
}

async function run(args: string[], respond: (request: Request) => Response, files: Record<string, string> = {}, env = {}) {
  const requests: Request[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    env: { SCHMAEH_URL: "https://schmaeh.test", SCHMAEH_TOKEN: "schmaeh_secret", ...env },
    fetch: (async (url: URL, init: RequestInit) => {
      const request = new Request(url, init);
      requests.push(request);
      return respond(request);
    }) as typeof fetch,
    read: async path => files[path]!,
    out: line => out.push(line),
    raw: bytes => out.push(`${bytes.length} bytes`),
    err: line => err.push(line),
  });
  return { code, requests, out, err };
}

test("only signing in and out and creating tokens is left to the browser", () => {
  expect(all.filter(([, spec]) => spec.browserOnly).map(([name]) => name)).toEqual(["auth.login", "auth.logout", "tokens.create"]);
});

test("every other action is a CLI command that can send every input the UI can", async () => {
  for (const [name, spec] of all) {
    if (spec.browserOnly) continue;
    expect(command(name)).toBeDefined();
    const input = sampleInput(spec);
    const args = [...name.split("."), ...pathParams(spec.path).map(key => String(input[key]))];
    for (const [key, param] of Object.entries(spec.params ?? {})) {
      const value = param.type === "json" ? JSON.stringify(input[key]) : String(input[key]);
      args.push(`--${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}=${value}`);
    }
    const { code, requests, err } = await run(args, () => Response.json({}));
    expect([name, code, err]).toEqual([name, 0, []]);
    const expected = actionRequest(name, input);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe(expected.method);
    expect(requests[0]!.url).toBe(`https://schmaeh.test${expected.path}`);
    expect(await requests[0]!.text()).toBe(expected.body ?? "");
    for (const [header, value] of Object.entries(expected.headers)) expect(requests[0]!.headers.get(header)).toBe(value);
    expect(requests[0]!.headers.get("Authorization")).toBe("Bearer schmaeh_secret");
  }
});

test("preset examples keep spaces and punctuation on the command line", async () => {
  const samples = ["Servus, Anna!", "Dein Korb ist leer.", "Änderungen speichern", "Bitte noch einmal."];
  const saved = await run(["presets", "update", "own-1", "--samples", JSON.stringify(samples)], () => Response.json({}));
  expect(saved.code).toBe(0);
  expect(await saved.requests[0]!.json()).toEqual({ samples });
});

test("every action has a server route that accepts its method", async () => {
  const empty = Object.assign(async () => [], { begin: async () => [] }) as unknown as SQL;
  for (const [name, spec] of all) {
    const { path, method, headers, body } = actionRequest(name, sampleInput(spec));
    const send = (db: SQL | undefined, token: string) => createApi(db, "admin-token")(
      new Request(`http://localhost${path}`, { method, body, headers: { ...headers, Authorization: `Bearer ${token}` } }),
      path.split("?")[0]!,
    );
    expect([name, (await send(undefined, "wrong")).status]).not.toEqual([name, 404]);
    expect([name, (await send(empty, "admin-token")).status]).not.toEqual([name, 405]);
  }
});

test("the lint rejects UI code that bypasses the actions", () => {
  const bad = [
    'fetch("https://example.com")', "window.fetch(url)", 'globalThis["fetch"](url)', "const f = fetch;", "new EventSource(url)",
    "navigator.sendBeacon(url)", 'const url = "/api/connections";', "const url = `/api/projects/${id}`;", 'const a = <a href="/api/auth/login" />;',
  ];
  for (const code of bad) expect([code, lintSource("src/app.tsx", code).length > 0]).toEqual([code, true]);
  expect(lintSource("src/app.tsx", '// fetch("/api/x")\nawait callAction("projects.list");')).toEqual([]);
  expect(lintSource("src/live.ts", "fetch(actionRequest(name).path)")).toEqual([]);
  expect(lintSource("src/live.ts", 'fetch("/api/connections")')).toHaveLength(1);
});

test("the CLI resolves the latest catalog, reads files and joins translations", async () => {
  const respond = (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/latest")) return Response.json({ catalog: digest });
    if (path.includes("/drafts/")) return Response.json(request.method === "PUT" ? { saved: 1 } : { drafts: [{ key: "a", value: "Eins", reviewed: true }] });
    return Response.json({ v: 1, sourceLocale: "en", entries: { a: { kind: "text", source: "One" }, b: { kind: "text", source: "Two" }, c: { kind: "local" } } });
  };
  const saved = await run(["drafts", "save", "demo", "latest", "de-AT", "--messages", "@de.json", "--no-reviewed"], respond, { "de.json": '{"b":"Zwei"}\n' });
  expect(saved.code).toBe(0);
  expect(saved.requests[1]!.url).toBe(`https://schmaeh.test/api/projects/demo/catalogs/${digest}/drafts/de-AT`);
  expect(await saved.requests[1]!.json()).toEqual({ messages: { b: "Zwei" }, reviewed: false });

  const missing = await run(["translations", "list", "demo", "de-AT", "--missing"], respond);
  expect(JSON.parse(missing.out[0]!).translations).toEqual([{ key: "b", kind: "text", source: "Two", value: null, reviewed: false }]);
});

test("the CLI separates usage errors from failed requests and keeps the token on HTTPS", async () => {
  const ok = () => Response.json({});
  expect(await run(["projects", "sync"], ok)).toMatchObject({ code: 2, requests: [] });
  expect(await run(["projects", "sync", "demo", "--nope", "1"], ok)).toMatchObject({ code: 2, requests: [] });
  expect(await run(["tokens", "create", "--name", "x"], ok)).toMatchObject({ code: 2, requests: [] });
  expect(await run(["projects", "list"], ok, {}, { SCHMAEH_URL: "http://schmaeh.test" })).toMatchObject({ code: 2, requests: [] });
  const failed = await run(["projects", "list"], () => Response.json({ error: "Authentication required" }, { status: 401 }));
  expect(failed.code).toBe(1);
  expect(failed.err[0]).toContain("Authentication required [401]");
  expect(failed.err[0]).not.toContain("schmaeh_secret");
});
