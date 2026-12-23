import { expect, test } from "bun:test";
import { listRepoFiles, readRepoBlob, type GitFile } from "../server/git";
import { drawIcon, imagesOf, likelyIcons, linkedIcon } from "../server/icons";
import { blurColors } from "../shared/blurhash";

const files = (...paths: string[]): GitFile[] => paths.map((path, i) => ({ path, blob: String(i), size: 100 }));
const best = (paths: string[], linked?: string) => likelyIcons(imagesOf(files(...paths)), linked).map(file => file.path);

test("finds the icon of an app among the images of its repository", () => {
  // The usual names in the usual folders, a drawing before pixels.
  expect(best(["src/screens/beach.png", "public/favicon.png", "public/logo.svg", "public/favicon.svg"])).toEqual(["public/favicon.svg", "public/favicon.png", "public/logo.svg"]);
  expect(best(["public/icon-192.png", "docs/icon.svg", "node_modules/x/icon.svg"])).toEqual(["public/icon-192.png"]);
  // What the page links to, then what app tools produce, then the same names deeper down, and small old files last.
  expect(best(["apps/web/public/favicon.ico", "apps/web/src/logo.svg", "app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp", "src/art/fox.svg"], "src/art/fox.svg"))
    .toEqual(["src/art/fox.svg", "app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp", "apps/web/src/logo.svg", "apps/web/public/favicon.ico"]);
  expect(best(["src-tauri/icons/icon.png", "src-tauri/icons/32x32.png", "ios/App/Assets.xcassets/AppIcon.appiconset/icon_1024.png"])).toEqual(["src-tauri/icons/icon.png", "ios/App/Assets.xcassets/AppIcon.appiconset/icon_1024.png"]);
  expect(best(["README.md", "src/index.ts"])).toEqual([]);
  expect(imagesOf([{ path: "icon.png", blob: "1", size: 50_000_000 }])).toEqual([]);
});

test("reads the icon a page links to", () => {
  expect(linkedIcon('<link rel="stylesheet" href="a.css"><link rel="icon" type="image/svg+xml" href="/src/assets/mark.svg?v=2" />')).toBe("src/assets/mark.svg");
  expect(linkedIcon('links: [{ rel: "preload", href: "/x.woff" }, { rel: "icon", href: "/fox.png" }]')).toBe("fox.png");
  expect(linkedIcon("<title>No icon</title>")).toBeUndefined();
});

const svg = (inside: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inside}</svg>`);
const rgb = (color: string) => color.match(/\d+/g)!.map(Number);

test("draws every kind of icon small, with a blur hash in its colours", async () => {
  const red = await drawIcon("icon.svg", svg('<rect width="64" height="64" fill="#c4122f"/>'));
  expect(await new Bun.Image(red.picture).metadata()).toEqual({ width: 192, height: 192, format: "webp" });
  for (const color of blurColors(red.blurhash)!.flat()) rgb(color).forEach((value, i) => expect(Math.abs(value - [196, 18, 47][i]!)).toBeLessThan(6));

  // Around a small red dot the blur is red too, not black or white.
  const dot = await drawIcon("dot.svg", svg('<circle cx="32" cy="32" r="8" fill="#c4122f"/>'));
  expect(rgb(blurColors(dot.blurhash)![0]![0]!)[0]).toBeGreaterThan(170);
  // Left blue, right yellow.
  const [middle] = blurColors((await drawIcon("two.svg", svg('<path fill="#0000ff" d="M0 0h32v64H0z"/><path fill="#ffff00" d="M32 0h32v64H32z"/>'))).blurhash)!.slice(1);
  expect(rgb(middle![0]!)[2]).toBeGreaterThan(rgb(middle![0]!)[0]!);
  expect(rgb(middle![2]!)[0]).toBeGreaterThan(rgb(middle![2]!)[2]!);

  // An .ico or .icns with PNGs in it: the largest one counts.
  const sized = async (size: number) => Buffer.from(await new Bun.Image(red.picture).resize(size, size).png().bytes());
  const packed = Buffer.concat([Buffer.from("icns0000"), await sized(16), await sized(64), await sized(32)]);
  expect((await new Bun.Image((await drawIcon("AppIcon.icns", packed)).picture).metadata()).width).toBe(64);

  // An .ico from before that: a bitmap, bottom up, with a mask below it. The upper half is see-through, the lower half green.
  const bitmap = Buffer.alloc(6 + 16 + 40 + 16 * 16 * 4 + 64);
  bitmap.writeUInt32LE(0x10000, 0); bitmap.writeUInt16LE(1, 4); bitmap.writeUInt32LE(22, 18);
  bitmap.writeUInt32LE(40, 22); bitmap.writeInt32LE(16, 26); bitmap.writeInt32LE(32, 30); bitmap.writeUInt16LE(1, 34); bitmap.writeUInt16LE(32, 36);
  for (let i = 0; i < 128; i++) bitmap.writeUInt32LE(0xff00aa00, 62 + i * 4);
  const old = await drawIcon("favicon.ico", bitmap);
  expect((await new Bun.Image(old.picture).metadata()).width).toBe(16);
  expect(rgb(blurColors(old.blurhash)![0]![1]!)[1]).toBeGreaterThan(140);

  expect(drawIcon("icon.png", new TextEncoder().encode("not a picture"))).rejects.toThrow();
  expect(drawIcon("icon.svg", new TextEncoder().encode("<html>"))).rejects.toThrow();
  expect(blurColors("LEHV6nWB2yk8pyo0adR*.7kCMdnj")).toBeUndefined();
});

test("lists all files of a repository, also when the host answers in pages", async () => {
  const asked: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    asked.push(`${url} ${new Headers(init.headers).get("Authorization")}`);
    const page = Number(new URL(url).searchParams.get("page") ?? 1);
    if (url.includes("/blobs/")) return Response.json({ encoding: "base64", size: 2, content: "aGk=\n" });
    return Response.json({ truncated: page < 3, tree: [{ type: "tree", path: `d${page}`, sha: "t" }, { type: "blob", path: `d${page}/a.png`, sha: `s${page}`, size: page }] });
  }) as unknown as typeof fetch;
  const gitea = { provider: "gitea" as const, host: "https://git.example", owner: "o", repo: "r", token: "secret", fetcher };
  expect((await listRepoFiles(gitea, "feature/x")).map(file => file.path)).toEqual(["d1/a.png", "d2/a.png", "d3/a.png"]);
  expect(asked[0]).toBe("https://git.example/api/v1/repos/o/r/git/trees/feature%2Fx?recursive=1&per_page=1000&page=1 Bearer secret");
  expect(new TextDecoder().decode(await readRepoBlob(gitea, "abc"))).toBe("hi");
  asked.length = 0;
  expect(await listRepoFiles({ ...gitea, provider: "github", host: "https://github.com", token: undefined }, "main")).toHaveLength(1);
  expect(asked).toEqual(["https://api.github.com/repos/o/r/git/trees/main?recursive=1 null"]);
});
