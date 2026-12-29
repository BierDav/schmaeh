import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { compatible, record } from "../packages/client/src/protocol";
import { createCatalog } from "../src/i18n/catalog";

const { values } = parseArgs({ options: {
  ref: { type: "string", default: "HEAD" },
  format: { type: "string", default: "import" },
} });
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const gitCommit = git("rev-parse", "--verify", "--end-of-options", `${values.ref}^{commit}`);
const notes = "src/i18n/en.context.json";
const catalog = createCatalog(JSON.parse(git("show", `${gitCommit}:src/i18n/en.json`)),
  git("ls-tree", "--name-only", gitCommit, notes) ? JSON.parse(git("show", `${gitCommit}:${notes}`)) : {});

if (values.format === "import") {
  console.log(JSON.stringify({ gitCommit, catalog }));
} else if (values.format === "de-AT") {
  const messages: unknown = JSON.parse(git("show", `${gitCommit}:scripts/schmaeh-de-AT.json`));
  if (!record(messages) || Object.keys(catalog.entries).some(key => !Object.hasOwn(messages, key)) ||
      Object.entries(messages).some(([key, value]) => !Object.hasOwn(catalog.entries, key) ||
        !compatible(catalog.entries[key]!, value))) throw new Error("German seed does not match the source catalog");
  console.log(JSON.stringify({ messages, reviewed: true }));
} else {
  throw new Error("Expected --format import or --format de-AT");
}
