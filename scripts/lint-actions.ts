/**
 * Keeps the CLI able to do everything the UI can: UI code may reach the server only through an
 * action in shared/actions.ts, because the CLI's commands are generated from those. Part of
 * `bun run check`.
 *
 * The delivery SDK (packages/client), which loads the UI's own translations, is outside src/ and so
 * not checked. It only reads published bundles, which are the CLI's `delivery` commands.
 */
import { parse } from "@babel/parser";
import { Glob } from "bun";

/** The one file that may use the network, to run actions. */
const TRANSPORT = "src/live.ts";
const NETWORK = new Set(["fetch", "EventSource", "XMLHttpRequest", "WebSocket", "WebTransport", "sendBeacon"]);
const SERVER_PATH = /^\/(api|v1)\//;

export type Finding = { file: string; line: number; message: string };

export function lintSource(file: string, code: string): Finding[] {
  const findings: Finding[] = [];
  const report = (node: { loc?: { start: { line: number } } }, message: string) =>
    findings.push({ file, line: node.loc?.start.line ?? 0, message });

  const visit = (node: any): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node.type !== "string") return;
    if (node.type.startsWith("TS") && node.type.endsWith("Keyword")) return;
    const text = node.type === "StringLiteral" ? node.value : node.type === "TemplateElement" ? node.value.cooked : undefined;
    if (typeof text === "string") {
      if (SERVER_PATH.test(text)) report(node, `server path "${text}": add an action to shared/actions.ts and use callAction or actionUrl`);
      // window["fetch"]
      else if (NETWORK.has(text) && file !== TRANSPORT) report(node, `"${text}": use callAction from src/live.ts`);
    }
    if (node.type === "Identifier" && NETWORK.has(node.name) && file !== TRANSPORT) {
      report(node, `${node.name}: use callAction from src/live.ts`);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== "loc" && value && typeof value === "object") visit(value);
    }
  };
  visit(parse(code, { sourceType: "module", plugins: ["typescript", "jsx"] }).program);
  return findings;
}

if (import.meta.main) {
  const root = new URL("..", import.meta.url).pathname;
  const findings: Finding[] = [];
  for (const file of new Glob("src/**/*.{ts,tsx}").scanSync(root)) {
    findings.push(...lintSource(file, await Bun.file(root + file).text()));
  }
  for (const { file, line, message } of findings) console.error(`${file}:${line}: ${message}`);
  if (findings.length) process.exit(1);
}
