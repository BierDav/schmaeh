import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import manifest from "../packages/client/package.json";

const { values } = parseArgs({ options: {
  channel: { type: "string", default: "stable" },
  retry: { type: "boolean" },
  reserve: { type: "boolean" },
  scheduled: { type: "boolean" },
} });
const channel = values.channel;
if (!/^(stable|alpha|beta|rc|nightly)$/.test(channel)) throw new Error("Unknown release channel");

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const versionPattern = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc|nightly)\.(\d+)(?:\.(\d+))?)?$/;
const namespace = "release-reservations/v";
const tags = git("tag", "--list", "--merged", "HEAD").split("\n").filter(Boolean);
const allTags = git("tag", "--list").split("\n").filter(Boolean);
const occupied = new Set(allTags.map(tag => tag.replace(/^release-reservations\//, "")).filter(tag => tag.startsWith("v")).map(tag => tag.slice(1)));
const results = (version: string, revision: string) => ({ release: true, version, revision, tag: channel === "stable" ? "latest" : channel });
let result: ReturnType<typeof results> | { release: false; reason: string };
function compare(a: string, b: string) {
  const x = versionPattern.exec(a)!;
  const y = versionPattern.exec(b)!;
  for (const i of [1, 2, 3, 5, 6]) {
    const delta = Number(x[i] ?? 0) - Number(y[i] ?? 0);
    if (delta) return delta;
  }
  return 0;
}
const forChannel = (version: string) => (versionPattern.exec(version)?.[4] ?? "stable") === channel && versionPattern.test(version);
if (values.retry) {
  const version = tags.filter(tag => tag.startsWith(namespace)).map(tag => tag.slice(namespace.length))
    .filter(forChannel).sort(compare).at(-1);
  if (!version) throw new Error(`No ${channel} reservation to retry`);
  result = results(version, git("rev-parse", `${namespace}${version}^{commit}`));
} else {
  const stable = tags.filter(tag => /^v\d+\.\d+\.\d+$/.test(tag)).map(tag => tag.slice(1)).sort(compare).at(-1);
  const previous = tags.filter(tag => tag.startsWith("v") && versionPattern.test(tag.slice(1)))
    .map(tag => tag.slice(1)).sort(compare).at(-1);
  const shipped = /^(packages\/client\/|scripts\/extract-heller\.ts$|bun\.lock$|LICENSE$)/;
  if (values.scheduled && (!previous ||
      !git("diff", "--name-only", `v${previous}`, "HEAD").split("\n").some(file => shipped.test(file)))) {
    result = { release: false, reason: "No SDK changes since the last release (or no manual release yet)." };
  } else {
    const registry = await fetch(`https://registry.npmjs.org/${encodeURIComponent(manifest.name)}`);
    if (registry.ok) {
      const { versions } = await registry.json() as { versions: Record<string, unknown> };
      for (const version of Object.keys(versions)) occupied.add(version);
    } else if (registry.status !== 404) throw new Error(`npm registry returned ${registry.status}`);
    let base = manifest.version;
    if (stable) {
      const [major, minor, patch] = stable.split(".").map(Number) as [number, number, number];
      const log = git("log", "--format=%B%x00", `v${stable}..HEAD`, "--", "packages/client", "scripts/extract-heller.ts", "bun.lock", "LICENSE");
      const subjects = log.split("\0").map(commit => commit.trim());
      base = subjects.some(commit => /^[^\n:]+!:|^BREAKING[ -]CHANGE:/m.test(commit)) ? `${major + 1}.0.0`
        : subjects.some(commit => /^feat(?:\([^)]*\))?:/.test(commit)) ? `${major}.${minor + 1}.0`
        : `${major}.${minor}.${patch + 1}`;
    }
    while (occupied.has(base)) {
      const [major, minor, patch] = base.split(".").map(Number) as [number, number, number];
      base = `${major}.${minor}.${patch + 1}`;
    }
    let version = base;
    if (channel === "nightly") {
      const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      const prefix = `${base}-nightly.${date}`;
      version = prefix;
      for (let n = 2; occupied.has(version); n++) version = `${prefix}.${n}`;
    } else if (channel !== "stable") {
      const stages = ["alpha", "beta", "rc"];
      if (stages.slice(stages.indexOf(channel) + 1).some(stage =>
        [...occupied].some(version => version.startsWith(`${base}-${stage}.`)))) throw new Error(`v${base} already reached a later prerelease channel`);
      for (let n = 1; ; n++) {
        version = `${base}-${channel}.${n}`;
        if (!occupied.has(version)) break;
      }
    }
    const revision = git("rev-parse", "HEAD");
    if (values.reserve) {
      const tag = namespace + version;
      git("tag", tag, revision);
      git("push", "origin", `refs/tags/${tag}`);
    }
    result = results(version, revision);
  }
}
console.log(JSON.stringify(result));
