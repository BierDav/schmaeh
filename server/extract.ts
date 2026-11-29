import { parse } from "@babel/parser";
import { posix } from "node:path";
import { inspectIcu, type IcuArgument, type IcuEntry } from "../packages/client/src/icu";
import { placeholders, record, safePart, type Catalog } from "../packages/client/src/protocol";

type Node = {
  type: string;
  name?: string;
  value?: string | number | Node;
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
  params?: Node[];
  typeAnnotation?: Node;
  body?: Node | Node[];
  operator?: string;
  left?: Node;
  right?: Node;
  test?: Node;
  consequent?: Node;
  alternate?: Node;
  object?: Node;
  property?: Node;
  async?: boolean;
  generator?: boolean;
  optional?: boolean;
  loc?: { start: { line: number; column: number } };
};
type Binding = { file: string; node: Node };

function stringValue(node: Node | undefined): string | undefined {
  if (node?.type === "StringLiteral" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && !node.expressions?.length) return node.quasis?.[0]?.value.cooked ?? undefined;
}

function argument(node: Node | undefined) {
  return node?.type === "Identifier" ? node.name : undefined;
}

function returned(node: Node): Node | undefined {
  if (!node.body || Array.isArray(node.body)) return;
  if (node.body.type !== "BlockStatement") return node.body;
  const list = node.body.body;
  return Array.isArray(list) && list.length === 1 && list[0]?.type === "ReturnStatement" ? list[0].argument : undefined;
}

function numberValue(node: Node | undefined): number | undefined {
  if (node?.type === "NumericLiteral" && typeof node.value === "number" && Number.isSafeInteger(node.value)) return node.value;
}

function exact(test: Node | undefined): { name: string; value: number } | undefined {
  if (test?.type !== "BinaryExpression" || test.operator !== "===") return;
  for (const [id, num] of [[test.left, test.right], [test.right, test.left]] as const) {
    const name = argument(id);
    const value = numberValue(num);
    if (name && value !== undefined) return { name, value };
  }
}

const quoteIcu = (literal: string, plural = false) => literal
  .replace(/'/g, "''").replace(plural ? /[{}#<>]+/g : /[{}<>]+/g, part => "'" + part + "'");

export async function extractTypeScriptCatalog(
  entryPath: string,
  readFile: (path: string) => Promise<string | undefined>,
  sourceLocale = "en",
): Promise<Catalog | undefined> {
  const files = new Map<string, string>();
  const modules = new Map<string, Map<string, Binding>>();
  const templates = new Map<string, Set<string>>();

  async function read(path: string): Promise<string> {
    const name = posix.normalize(path).replace(/^\/+/, "");
    if (files.has(name)) return files.get(name)!;
    if (name.startsWith("../") || name.includes(":") || name.includes("\\")) {
      throw new Error("Invalid repository path");
    }
    const content = await readFile(name);
    if (content === undefined) throw new Error(`Missing ${name}`);
    files.set(name, content);
    return content;
  }

  async function resolve(from: string, specifier: string): Promise<string> {
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const path = posix.join(posix.dirname(from), specifier);
      return path.endsWith(".ts") ? path : path + ".ts";
    }
    if (specifier === "@heller/ds/i18n/en") {
      const manifest: unknown = JSON.parse(await read("packages/ds/package.json"));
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

  async function load(file: string): Promise<Map<string, Binding>> {
    const normalized = posix.normalize(file).replace(/^\/+/, "");
    if (modules.has(normalized)) return modules.get(normalized)!;
    const bindings = new Map<string, Binding>();
    const template = new Set<string>();
    modules.set(normalized, bindings);
    templates.set(normalized, template);
    const source = await read(normalized);
    for (const statement of parse(source, { sourceType: "module", plugins: ["typescript"] }).program.body) {
      if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
        for (const spec of statement.specifiers) {
          if (spec.type === "ImportSpecifier" && spec.importKind === "type") continue;
          if (spec.type === "ImportSpecifier" && statement.source.value === "@solid-primitives/i18n" &&
              spec.imported.type === "Identifier" && spec.imported.name === "template") {
            template.add(spec.local.name);
            continue;
          }
          if (spec.type !== "ImportDefaultSpecifier") throw new Error(`${normalized}: unsupported import`);
          const imported = (await load(await resolve(normalized, statement.source.value))).get("default");
          if (!imported) throw new Error(`${normalized}: could not find default export of ${statement.source.value}`);
          bindings.set(spec.local.name, imported);
        }
      } else if (statement.type === "ExportDefaultDeclaration") {
        bindings.set("default", { file: normalized, node: statement.declaration as Node });
      } else {
        const decl = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        if (decl?.type === "VariableDeclaration" && decl.kind === "const") {
          for (const { id, init } of decl.declarations) if (id.type === "Identifier" && init) {
            bindings.set(id.name, { file: normalized, node: init as Node });
          }
        }
      }
    }
    return bindings;
  }

  function convertFunction(file: string, node: Node): IcuEntry | undefined {
    if (node.async || node.generator) return;
    const args: IcuArgument[] = [];
    for (const param of node.params ?? []) {
      const type = param.typeAnnotation?.typeAnnotation?.type;
      if (param.type !== "Identifier" || !param.name || param.optional ||
          (type !== "TSStringKeyword" && type !== "TSNumberKeyword")) return;
      args.push({ name: param.name, type: type === "TSStringKeyword" ? "string" : "number" });
    }
    const types = new Map(args.map(arg => [arg.name, arg.type]));

    function literal(n: Node | undefined, plural?: string): string | undefined {
      const str = stringValue(n);
      if (str !== undefined) return quoteIcu(str, plural !== undefined);
      if (n?.type === "BinaryExpression" && n.operator === "+" &&
          (stringValue(n.left) !== undefined || stringValue(n.right) !== undefined)) {
        const left = literal(n.left, plural);
        const right = literal(n.right, plural);
        if (left !== undefined && right !== undefined) return left + right;
      }
      if (n?.type === "TemplateLiteral" && n.quasis?.length) {
        let pattern = quoteIcu(n.quasis[0]!.value.cooked ?? "", plural !== undefined);
        for (const [i, expr] of (n.expressions ?? []).entries()) {
          const name = argument(expr);
          let value: string;
          if (name && types.has(name)) value = name === plural ? "#" : `{${name}}`;
          else {
            const condition = expr.type === "ConditionalExpression" ? exact(expr.test) : undefined;
            if (!condition || types.get(condition.name) !== "number") return;
            const yes = literal(expr.consequent, condition.name);
            const no = literal(expr.alternate, condition.name);
            if (yes === undefined || no === undefined) return;
            value = `{${condition.name}, plural, ${condition.value === 1 ? "one" : "=" + condition.value} {${yes}} other {${no}}}`;
          }
          pattern += value + quoteIcu(n.quasis[i + 1]!.value.cooked ?? "", plural !== undefined);
        }
        return pattern;
      }
    }

    function pluralHelper(n: Node | undefined, selector?: string): { name: string; one: string; other: string } | undefined {
      if (n?.type !== "CallExpression" || n.arguments?.length !== 3) return;
      const [count, singular, multiple] = n.arguments;
      const name = argument(count);
      const one = name && literal(singular, name);
      const many = stringValue(multiple);
      const id = argument(n.callee);
      if (!name || types.get(name) !== "number" || one === undefined || many === undefined ||
          !id || selector && name !== selector) return;
      const helper = modules.get(file)?.get(id)?.node;
      if (helper?.type !== "ArrowFunctionExpression" || helper.params?.length !== 3 || helper.async) return;
      const [counter, singularParameter, multipleParameter] = helper.params.map(argument);
      if (!counter || !singularParameter || !multipleParameter) return;
      const body = returned(helper);
      if (body?.type !== "ConditionalExpression" || exact(body.test)?.name !== counter ||
          exact(body.test)?.value !== 1 || argument(body.consequent) !== singularParameter) return;
      const replace = body.alternate;
      const member = replace?.callee;
      if (replace?.type !== "CallExpression" || replace.arguments?.length !== 2 ||
          member?.type !== "MemberExpression" || member.computed || argument(member.object) !== multipleParameter ||
          argument(member.property) !== "replace") return;
      const [marker, substitution] = replace.arguments;
      const token = stringValue(marker);
      if (!token || substitution?.type !== "CallExpression" || argument(substitution.callee) !== "String" ||
          modules.get(file)?.has("String") || substitution.arguments?.length !== 1 ||
          argument(substitution.arguments[0]) !== counter) return;
      const i = many.indexOf(token);
      const other = i < 0 ? quoteIcu(many, true) : quoteIcu(many.slice(0, i), true) + "#" + quoteIcu(many.slice(i + token.length), true);
      return { name, one, other };
    }

    function expression(n: Node | undefined): string | undefined {
      const simple = literal(n);
      if (simple !== undefined) return simple;
      const helper = pluralHelper(n);
      if (helper) return `{${helper.name}, plural, one {${helper.one}} other {${helper.other}}}`;
      if (n?.type !== "ConditionalExpression") return;
      const first = exact(n.test);
      const truthy = argument(n.test);
      const name = first?.name ?? truthy;
      if (!name || types.get(name) !== "number") return;
      if (truthy) {
        const many = pluralHelper(n.consequent, name);
        const zero = literal(n.alternate, name);
        if (many && zero !== undefined) return `{${name}, plural, =0 {${zero}} one {${many.one}} other {${many.other}}}`;
        return;
      }
      let branch: Node | undefined = n;
      const options: string[] = [];
      const seen = new Set<number>();
      while (branch?.type === "ConditionalExpression") {
        const condition = exact(branch.test);
        const value = literal(branch.consequent, name);
        if (condition?.name !== name || value === undefined || seen.has(condition.value)) return;
        seen.add(condition.value);
        options.push(`${condition.value === 1 ? "one" : "=" + condition.value} {${value}}`);
        branch = branch.alternate;
      }
      const other = literal(branch, name);
      return other === undefined ? undefined : `{${name}, plural, ${options.join(" ")} other {${other}}}`;
    }

    const source = expression(returned(node));
    if (!source?.length) return;
    try { inspectIcu(source, args); } catch { return; }
    return { kind: "icu", source, args };
  }

  let rootBindings: Map<string, Binding>;
  try {
    rootBindings = await load(entryPath);
  } catch {
    return undefined;
  }
  const root = rootBindings.get("en") ?? rootBindings.get("default");
  if (!root) return undefined;

  const entries: Catalog["entries"] = Object.create(null);
  const visiting = new Set<Node>();
  function visit(file: string, node: Node, path: string[]) {
    if (visiting.has(node)) throw new Error(`${file}: circular dictionary`);
    visiting.add(node);
    try {
      if (node.type === "Identifier") {
        const binding = modules.get(file)?.get(node.name!);
        if (!binding) throw new Error(`${file}: unknown dictionary identifier ${node.name}`);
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
              !safePart(key) || seen.has(key)) throw new Error(`${file}: expected unique literal dictionary key`);
          seen.add(key);
          visit(file, prop.value as Node, [...path, key]);
        }
        return;
      }
      if (!path.length) throw new Error(`${file}: expected dictionary object`);
      const key = path.join(".");
      if (["ArrowFunctionExpression", "FunctionExpression"].includes(node.type)) {
        entries[key] = convertFunction(file, node) ?? { kind: "local" };
        return;
      }
      const isTemplate = node.type === "CallExpression" &&
        node.callee?.type === "Identifier" && templates.get(file)?.has(node.callee.name!);
      const text = isTemplate && node.arguments?.length === 1 ? node.arguments[0]! : node;
      const source = text.type === "StringLiteral" ? text.value :
        text.type === "TemplateLiteral" && !text.expressions?.length ? text.quasis?.[0]?.value.cooked : undefined;
      if (typeof source !== "string") throw new Error(`${file}: unsupported message expression (${node.type})`);
      entries[key] = { kind: placeholders(source).length ? "template" : "text", source };
    } finally {
      visiting.delete(node);
    }
  }

  visit(root.file, root.node, []);
  if (!Object.keys(entries).length) return undefined;
  return { v: 1, sourceLocale, entries };
}
