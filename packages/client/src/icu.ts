import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { IntlMessageFormat } from "intl-messageformat";

/** For tools that show how a pattern reads; apps use [localizedFunction]. */
export { parse as parseIcu, TYPE as IcuType, type MessageFormatElement as IcuNode };

export type IcuArgument = { name: string; type: "string" | "number" };
export type IcuEntry = { kind: "icu"; source: string; args: readonly IcuArgument[] };

const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const pluralCategories = new Set(["zero", "one", "two", "few", "many", "other"]);

export function inspectIcu(pattern: string, args: readonly IcuArgument[]) {
  if (pattern.length > 16_384) throw new RangeError("Message exceeds the size limit");
  const argTypes = new Map<string, IcuArgument["type"]>();
  for (const arg of args) {
    if (!namePattern.test(arg.name) || ["__proto__", "prototype", "constructor"].includes(arg.name) ||
        argTypes.has(arg.name)) throw new TypeError("Invalid ICU argument name");
    argTypes.set(arg.name, arg.type);
  }
  const ast = parse(pattern, { requiresOtherClause: true });
  const used = new Set<string>();
  // Select keys and exact plural matchers express program behavior; preserve them on translation.
  const branches = new Set<string>();
  function inspect(nodes: MessageFormatElement[], depth: number) {
    if (depth > 12) throw new RangeError("Message nesting limit exceeded");
    for (const node of nodes) {
      if (node.type === TYPE.literal || node.type === TYPE.pound) continue;
      const type = argTypes.get(node.value);
      if (!type) throw new TypeError("Undeclared ICU argument");
      used.add(node.value);
      if (node.type === TYPE.argument) continue;
      if (node.type !== TYPE.select && node.type !== TYPE.plural) throw new TypeError("Unsupported ICU format");
      const kind = node.type === TYPE.select ? "select" : node.pluralType;
      if (type !== (kind === "select" ? "string" : "number") || node.type === TYPE.plural && node.offset !== 0) {
        throw new TypeError("Invalid ICU selector or offset");
      }
      branches.add(`${node.value}:${kind}`);
      for (const [key, option] of Object.entries(node.options)) {
        if (node.type === TYPE.select && (!/^[A-Za-z0-9_-]+$/.test(key) ||
            ["__proto__", "prototype", "constructor"].includes(key))) throw new TypeError("Unsupported selector key");
        if (node.type === TYPE.plural && !pluralCategories.has(key) &&
            (!/^=-?(?:0|[1-9]\d*)$/.test(key) || !Number.isSafeInteger(Number(key.slice(1))))) {
          throw new TypeError("Unsupported exact plural match");
        }
        if (key !== "other" && (kind === "select" || key.startsWith("="))) branches.add(`${node.value}:${kind}:${key}`);
        inspect(option.value, depth + 1);
      }
    }
  }
  inspect(ast, 0);
  return { ast, used: [...used].sort().join(","), branches: [...branches].sort().join(",") };
}

export function compatibleIcu(entry: IcuEntry, translation: string) {
  try {
    const source = inspectIcu(entry.source, entry.args);
    const target = inspectIcu(translation, entry.args);
    return source.used === target.used && source.branches === target.branches;
  } catch {
    return false;
  }
}

export type FunctionBinding = IcuEntry | {
  entry: IcuEntry;
  project: (args: readonly unknown[]) => Record<string, string | number>;
  render?: (translated: string, args: readonly unknown[], fallback: () => unknown) => unknown;
};

export function localizedFunction(binding: FunctionBinding, value: string, locale: string, fallback: (...args: unknown[]) => unknown) {
  const entry = "entry" in binding ? binding.entry : binding;
  if (!compatibleIcu(entry, value)) return undefined;
  const ast = inspectIcu(value, entry.args).ast;
  const formatter = new IntlMessageFormat(ast, locale);
  return function (this: unknown, ...args: unknown[]) {
    const source = () => fallback.apply(this, args);
    let text: string;
    try {
      const values = "entry" in binding ? binding.project(args) :
        Object.fromEntries(entry.args.map((arg, i) => [arg.name, args[i]]));
      for (const arg of entry.args) {
        if (!Object.hasOwn(values, arg.name) || typeof values[arg.name] !== arg.type ||
            arg.type === "number" && !Number.isFinite(values[arg.name])) throw new TypeError("Invalid formatter argument");
      }
      const formatted = formatter.format(values as Record<string, string | number>);
      if (typeof formatted !== "string") throw new TypeError("Expected formatted text");
      text = formatted;
    } catch {
      return source();
    }
    return "entry" in binding && binding.render ? binding.render(text, args, source) : text;
  };
}
