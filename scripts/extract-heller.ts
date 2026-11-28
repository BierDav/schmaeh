import { parse } from "@babel/parser";
import { posix } from "node:path";
import { parseArgs } from "node:util";
import { canonical, placeholders, record, safePart, type Catalog } from "../packages/client/src/protocol";

const { values } = parseArgs({
  options: {
    repo: { type: "string" },
    ref: { type: "string", default: "HEAD" },
    entry: { type: "string", default: "src/i18n/en/index.ts" },
  },
});
if (!values.repo) throw new Error("Usage: bun run extract:heller --repo PATH [--ref GIT_REF]");

function git(args: string[]) {
  return Bun.spawnSync(["git", "-C", values.repo!, ...args], { stderr: "pipe" });
}
const ref = git(["rev-parse", "--verify", "--end-of-options", values.ref + "^{commit}"]);
const gitCommit = ref.stdout.toString().trim();
if (ref.exitCode || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gitCommit)) {
  throw new Error("Ref must resolve to a Git commit");
}
const files = new Map<string, string>();
function read(path: string) {
  if (files.has(path)) return files.get(path)!;
  const name = posix.normalize(path);
  if (name.startsWith("../") || name.startsWith("/") || name.includes(":")) throw new Error("Invalid repository path");
  const result = git(["show", `${gitCommit}:${name}`]);
  if (result.exitCode) throw new Error(`Missing ${path} at ${gitCommit}`);
  const content = result.stdout.toString();
  files.set(path, content);
  return content;
}

type Node = {
  type: string;
  name?: string;
  value?: string | Node;
  id?: Node;
  init?: Node;
  key?: Node;
  computed?: boolean;
  argument?: Node;
  arguments?: Node[];
  callee?: Node;
  expression?: Node;
  properties?: Node[];
  quasis?: { value: { cooked: string | null } }[];
  expressions?: Node[];
  loc?: { start: { line: number; column: number } };
};
type Binding = { file: string; node: Node };
const modules = new Map<string, Map<string, Binding>>();
const templates = new Map<string, Set<string>>();

function resolve(from: string, specifier: string) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const path = posix.join(posix.dirname(from), specifier);
    return path.endsWith(".ts") ? path : path + ".ts";
  }
  // The pilot has one workspace value import. Read its export from the same commit.
  if (specifier === "@heller/ds/i18n/en") {
    const manifest: unknown = JSON.parse(read("packages/ds/package.json"));
    if (record(manifest) && record(manifest.exports)) {
      const target = manifest.exports["./i18n/en"] ?? manifest.exports["./i18n/*"];
      if (typeof target === "string" && target.startsWith("./")) {
        const path = posix.join("packages/ds", target.replace("*", "en"));
        if (path.startsWith("packages/ds/")) return path;
      }
    }
  }
  throw new Error(`${from}: unsupported value import ${specifier}`);
}

function load(file: string) {
  if (modules.has(file)) return modules.get(file)!;
  const bindings = new Map<string, Binding>();
  const template = new Set<string>();
  modules.set(file, bindings);
  templates.set(file, template);
  for (const statement of parse(read(file), { sourceType: "module", plugins: ["typescript"] }).program.body) {
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
      for (const spec of statement.specifiers) {
        if (spec.type === "ImportSpecifier" && spec.importKind === "type") continue;
        if (spec.type === "ImportSpecifier" && statement.source.value === "@solid-primitives/i18n" &&
            spec.imported.type === "Identifier" && spec.imported.name === "template") {
          template.add(spec.local.name);
          continue;
        }
        if (spec.type !== "ImportDefaultSpecifier") throw new Error(`${file}: unsupported import`);
        const imported = load(resolve(file, statement.source.value)).get("default");
        if (!imported) throw new Error(`${file}: could not find default export of ${statement.source.value}`);
        bindings.set(spec.local.name, imported);
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      bindings.set("default", { file, node: statement.declaration as Node });
    } else {
      const decl = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      if (decl?.type === "VariableDeclaration" && decl.kind === "const") {
        for (const { id, init } of decl.declarations) if (id.type === "Identifier" && init) {
          bindings.set(id.name, { file, node: init as Node });
        }
      }
    }
  }
  return bindings;
}

function fail(file: string, node: Node, reason: string): never {
  throw new Error(`${file}:${node.loc?.start.line ?? "?"}:${node.loc?.start.column ?? "?"}: ${reason}`);
}

const entries: Catalog["entries"] = Object.create(null);
const visiting = new Set<Node>();
function visit(file: string, node: Node, path: string[]) {
  if (visiting.has(node)) fail(file, node, "Circular dictionary");
  visiting.add(node);
  try {
    if (node.type === "Identifier") {
      const binding = load(file).get(node.name!);
      if (!binding) fail(file, node, "Unknown dictionary identifier");
      return visit(binding.file, binding.node, path);
    }
    if (["TSSatisfiesExpression", "TSAsExpression", "TSNonNullExpression"].includes(node.type)) {
      return visit(file, node.expression!, path);
    }
    if (node.type === "ObjectExpression") {
      const seen = new Set<string>();
      for (const prop of node.properties!) {
        const key = prop.key?.type === "Identifier" ? prop.key.name : prop.key?.value;
        if (prop.type !== "ObjectProperty" || prop.computed || typeof key !== "string" ||
            !safePart(key) || seen.has(key)) fail(file, prop, "Expected a unique literal dictionary key");
        seen.add(key);
        visit(file, prop.value as Node, [...path, key]);
      }
      return;
    }
    if (!path.length) fail(file, node, "Expected a dictionary object");
    const key = path.join(".");
    if (["ArrowFunctionExpression", "FunctionExpression"].includes(node.type)) {
      entries[key] = { kind: "local" };
      return;
    }
    const template = node.type === "CallExpression" &&
      node.callee?.type === "Identifier" && templates.get(file)?.has(node.callee.name!);
    const text = template && node.arguments?.length === 1 ? node.arguments[0]! : node;
    const source = text.type === "StringLiteral" ? text.value :
      text.type === "TemplateLiteral" && !text.expressions?.length ? text.quasis?.[0]?.value.cooked : undefined;
    if (typeof source !== "string") fail(file, node, `Unsupported message expression (${node.type})`);
    entries[key] = { kind: placeholders(source).length ? "template" : "text", source };
  } finally {
    visiting.delete(node);
  }
}

const file = values.entry;
const root = load(file).get("en");
if (!root) throw new Error("Expected an exported en dictionary");
visit(root.file, root.node, []);
const catalog: Catalog = { v: 1, sourceLocale: "en", entries };
console.log(canonical({ gitCommit, catalog }));
