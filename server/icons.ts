/**
 * App icons. Schmäh looks for them among the images of an app's repository, takes the one somebody chose by its path or else the most
 * likely one, makes it small and keeps it in S3. A picture is known by the hash Git gives it, so it only changes when the file does.
 */
import type { SQL } from "bun";
import { initWasm, Resvg, type ResvgRenderOptions } from "@resvg/resvg-wasm";
import wasm from "@resvg/resvg-wasm/index_bg.wasm" with { type: "file" };
import { blurhash } from "../shared/blurhash";
import { getFederatedAccessToken, latestSession, type GitProvider, type OAuthProviderConfig, type SessionRecord } from "./auth";
import { emitProjectEvent } from "./events";
import { listRepoFiles, readRepoBlob, type GitFile, type RepoAccess } from "./git";
import { ProblemError } from "./problems";

/** Where pictures are kept. */
export type Pictures = { read(key: string): Promise<Uint8Array | undefined>; write(key: string, bytes: Uint8Array): Promise<unknown> };

/** The bucket from S3_BUCKET, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY; nothing without a bucket. */
export function bucket(env: Record<string, string | undefined>): Pictures | undefined {
  if (!env.S3_BUCKET) return;
  const s3 = new Bun.S3Client({ bucket: env.S3_BUCKET, endpoint: env.S3_ENDPOINT, region: env.S3_REGION, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY });
  return {
    async read(key) {
      try { return await s3.file(key).bytes(); } catch (cause) {
        if ((cause as { code?: string }).code === "NoSuchKey") return;
        throw cause;
      }
    },
    write: (key, bytes) => s3.write(key, bytes, { type: "image/webp" }),
  };
}

const IMAGE = /\.(svg|png|webp|jpe?g|gif|ico|icns)$/i;
/** Nobody draws an icon of this size, and the server has to hold it in memory. */
const LARGEST = 4 * 1024 * 1024;
export const imagesOf = (files: GitFile[]) => files.filter(file => IMAGE.test(file.path) && file.size <= LARGEST);

const NAMES = ["favicon", "icon", "app-icon", "appicon", "logo", "mark"];
const FOLDERS = ["", "public", "static", "app", "src", "src/app", "assets", "src/assets", "brand"];
const NAMED = /^(.*?)(?:[-_@]?\d+(?:x\d+)?)?\.(svg|png|webp)$/;
/** Icons that the tools for apps keep in a place of their own. */
const BUILT = /(^|\/)(src-tauri\/icons\/(icon|128x128@2x)\.png|[^/]+\.appiconset\/[^/]+\.png|mipmap-xxx?hdpi\/ic_launcher(_round)?\.(png|webp)|apple-touch-icon[^/]*\.png|android-chrome-\d+x\d+\.png|web-app-manifest-\d+x\d+\.png)$/i;
const NOT_ITS_OWN = /(^|\/)(node_modules|vendor|third[-_]party|tests?|__tests__|fixtures|examples?|samples?|docs?|\.[^/]+)\//i;
const PAGES = ["index.html", "public/index.html", "src/index.html", "app/root.tsx", "src/root.tsx", "app/routes/__root.tsx", "src/routes/__root.tsx"];

/** What a page names as its icon, as a path in the repository. */
export function linkedIcon(page: string): string | undefined {
  const link = [...page.matchAll(/<link\b[^<>]*>/gi)].map(([tag]) => tag).find(tag => /\brel=["'](?:shortcut )?icon["']/i.test(tag))
    ?? page.split("}").find(part => /\brel\s*:\s*["'](?:shortcut )?icon["']/i.test(part));
  return /\bhref\s*[=:]\s*["']([^"'?]+)/i.exec(link ?? "")?.[1]?.trim().replace(/^\.?\//, "");
}

/**
 * The images that may be an app's icon, the likeliest first: what goes by the usual names in the usual folders, what its page links to,
 * what the tools for apps produce, then the usual names anywhere. Old .ico files are small, so they come last.
 */
export function likelyIcons(images: GitFile[], linked?: string): GitFile[] {
  const place = (file: GitFile): number | undefined => {
    const path = file.path.toLowerCase(), slash = path.lastIndexOf("/"), folder = path.slice(0, Math.max(0, slash));
    const [, name = "", kind] = NAMED.exec(path.slice(slash + 1)) ?? [], usual = NAMES.indexOf(name), depth = path.split("/").length;
    if (usual >= 0 && FOLDERS.includes(folder)) return usual * 100 + (kind === "svg" ? 0 : 50) + FOLDERS.indexOf(folder);
    if (linked && (file.path === linked || file.path === `public/${linked}`) && !path.endsWith(".ico")) return 1000;
    if (NOT_ITS_OWN.test(path)) return;
    if (BUILT.test(path)) return 2000 + depth;
    if (usual >= 0) return 3000 + depth * 10 + usual;
    if (/(^|\/)(favicon|icon|app-?icon)\.(ico|icns)$/.test(path)) return 4000 + depth;
  };
  return images.map(file => ({ file, at: place(file) })).filter((item): item is { file: GitFile; at: number } => item.at !== undefined)
    // Of the same picture in several sizes the largest one is the best.
    .sort((a, b) => a.at - b.at || b.file.size - a.file.size).map(item => item.file);
}

/** An .ico or .icns holds the same picture in several sizes. The largest PNG among them, or else the largest bitmap. */
function unpack(bytes: Uint8Array): Uint8Array {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), signature = Buffer.from("89504e470d0a1a0a", "hex");
  let best: { width: number; at: number } | undefined;
  for (let at = data.indexOf(signature); at >= 0 && at + 24 <= data.length; at = data.indexOf(signature, at + 8)) {
    const width = data.readUInt32BE(at + 16);
    if (!best || width > best.width) best = { width, at };
  }
  if (best) return data.subarray(best.at);
  if (data.length < 6 || data.readUInt32LE(0) !== 0x10000) return bytes;
  // A bitmap in an .ico has no file header and claims twice its height, for a mask below it.
  const entries = Array.from({ length: data.readUInt16LE(4) }, (_, i) => 6 + 16 * i).filter(entry => entry + 16 <= data.length).map(entry => data.readUInt32LE(entry + 12)).filter(at => at + 40 <= data.length && data.readUInt16LE(at + 14) === 32);
  const at = entries.sort((a, b) => data.readInt32LE(b + 4) - data.readInt32LE(a + 4))[0];
  if (at === undefined) return bytes;
  const width = data.readInt32LE(at + 4), height = data.readInt32LE(at + 8) / 2, size = width * height * 4, header = Buffer.alloc(14 + 108);
  header.write("BM");
  header.writeUInt32LE(header.length + size, 2);
  header.writeUInt32LE(header.length, 10);
  header.writeUInt32LE(108, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(32, 28);
  // The longer header says where the transparency is.
  header.writeUInt32LE(3, 30);
  [0xff0000, 0xff00, 0xff, 0xff000000].forEach((mask, i) => header.writeUInt32LE(mask, 54 + i * 4));
  return Buffer.concat([header, data.subarray(at + 40, at + 40 + size)]);
}

let renderer: Promise<unknown> | undefined;
async function render(svg: string | Uint8Array, options?: ResvgRenderOptions) {
  // The bundle has the file beside it, a checkout has it in node_modules.
  await (renderer ??= initWasm(Bun.file(new URL(wasm, import.meta.url)).arrayBuffer()));
  const drawing = new Resvg(svg, options), picture = drawing.render();
  try { return { pixels: picture.pixels, png: picture.asPng() }; } finally { picture.free(); drawing.free(); }
}

/** Enough for the largest icon in the UI on a sharp screen. */
const SIZE = 192, BLUR = 32;

/** A small copy of an image, and the hash to show before it has loaded. */
export async function drawIcon(path: string, bytes: Uint8Array): Promise<{ picture: Uint8Array; blurhash: string }> {
  try { return await draw(path, bytes); } catch (cause) { throw new ProblemError("icon_unreadable", `Cannot read ${path} as an image: ${cause instanceof Error ? cause.message : cause}`); }
}

async function draw(path: string, bytes: Uint8Array) {
  const source = /\.svg$/i.test(path) ? (await render(bytes, { fitTo: { mode: "width", value: SIZE } })).png : /\.(ico|icns)$/i.test(path) ? unpack(bytes) : bytes;
  const limits = { maxPixels: 4096 * 4096 };
  const picture = await new Bun.Image(source, limits).resize(SIZE, SIZE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 90 }).bytes();
  const small = Buffer.from(await new Bun.Image(source, limits).resize(BLUR, BLUR).png().bytes()).toString("base64");
  // The renderer gives us the pixels, which Bun does not.
  const { pixels } = await render(`<svg xmlns="http://www.w3.org/2000/svg" width="${BLUR}" height="${BLUR}"><image width="${BLUR}" height="${BLUR}" href="data:image/png;base64,${small}"/></svg>`);
  // Where the icon is transparent, its own mean colour goes on, so that the blur fits on light and dark. Colours come multiplied by their opacity.
  const sum = [0, 0, 0, 0];
  pixels.forEach((value, i) => { sum[i % 4]! += value; });
  const filled = pixels.map((value, i) => (i % 4 === 3 ? 255 : Math.min(255, value + (1 - pixels[i - (i % 4) + 3]! / 255) * 255 * sum[i % 4]! / (sum[3]! || 1))));
  return { picture, blurhash: blurhash(filled, BLUR) };
}

type Connection = { provider: GitProvider; host: string; owner: string; repo: string; branch: string; created_by: string | null; icon_path: string };

export class Icons {
  /** Scans of the same app wait for each other. */
  private readonly turns = new Map<string, Promise<void>>();
  constructor(private readonly db: SQL, private readonly pictures: Pictures | undefined, private readonly auth?: OAuthProviderConfig) {}

  /** Whether there is a place to keep icons. */
  get on(): boolean { return Boolean(this.pictures); }

  private async repository(project: string, session?: SessionRecord): Promise<{ conn: Connection; repo: RepoAccess } | undefined> {
    const [conn] = await this.db`SELECT provider, host, owner, repo, branch, created_by, icon_path FROM project_connections WHERE project = ${project}` as Connection[];
    if (!conn) return;
    // Whoever asks may have no login at this Git host; the one who connected the app has.
    for (const login of [session, await latestSession(this.db, conn.created_by)]) {
      const target = login?.user.linkedAccounts?.[conn.provider]?.target;
      const token = login && target ? await getFederatedAccessToken(this.auth, login, target, this.db) : undefined;
      if (token) return { conn, repo: { ...conn, token } };
    }
    return { conn, repo: conn };
  }

  /** The images of an app's repository, the likeliest icons first, with the path somebody chose and the one in use. */
  async list(project: string, session?: SessionRecord) {
    const found = await this.repository(project, session);
    if (!found) return;
    const images = imagesOf(await listRepoFiles(found.repo, found.conn.branch)), likely = likelyIcons(images);
    const [used] = await this.db`SELECT path FROM project_icons WHERE project = ${project}` as { path: string }[];
    return { on: this.on, chosen: found.conn.icon_path, used: used?.path ?? null, images: [...likely, ...images.filter(image => !likely.includes(image))] };
  }

  /** Follows the repository: brings in the icon if it is another one than before. */
  refresh(project: string, session?: SessionRecord): Promise<void> {
    const turn = (this.turns.get(project) ?? Promise.resolve()).catch(() => {}).then(() => this.scan(project, session));
    this.turns.set(project, turn);
    return turn.finally(() => { if (this.turns.get(project) === turn) this.turns.delete(project); });
  }

  private async scan(project: string, session?: SessionRecord) {
    if (!this.pictures) return;
    const found = await this.repository(project, session);
    if (!found) return;
    await this.db`UPDATE project_connections SET icon_checked_at = now() WHERE project = ${project}`;
    const { conn, repo } = found, files = await listRepoFiles(repo, conn.branch), images = imagesOf(files);
    const chosen = images.find(image => image.path === conn.icon_path);
    let candidates = chosen ? [chosen] : likelyIcons(images);
    if (!chosen && !(candidates[0] && FOLDERS.includes(candidates[0].path.split("/").slice(0, -1).join("/")))) {
      const page = PAGES.map(path => files.find(file => file.path === path)).find(Boolean);
      if (page) candidates = likelyIcons(images, linkedIcon(new TextDecoder().decode(await readRepoBlob(repo, page.blob))));
    }
    const [before] = await this.db`SELECT path, blob FROM project_icons WHERE project = ${project}` as { path: string; blob: string }[];
    for (const image of candidates.slice(0, 3)) {
      if (before?.path === image.path && before.blob === image.blob) return;
      try {
        const icon = await drawIcon(image.path, await readRepoBlob(repo, image.blob));
        await this.pictures.write(keyOf(project, image.blob), icon.picture);
        await this.db`INSERT INTO project_icons (project, path, blob, blurhash) VALUES (${project}, ${image.path}, ${image.blob}, ${icon.blurhash})
          ON CONFLICT (project) DO UPDATE SET path = excluded.path, blob = excluded.blob, blurhash = excluded.blurhash, updated_at = now()`;
        emitProjectEvent(project, { type: "overview" });
        return;
      } catch (cause) {
        if (chosen) throw cause;
        this.failed(project, cause);
      }
    }
    if (before) {
      await this.db`DELETE FROM project_icons WHERE project = ${project}`;
      emitProjectEvent(project, { type: "overview" });
    }
  }

  /** Remembers which file somebody chose; an empty path leaves the choice to Schmäh. False without such an app or image. */
  async choose(project: string, path: string, session?: SessionRecord): Promise<boolean> {
    const found = await this.repository(project, session);
    if (!found) return false;
    if (path) {
      const image = imagesOf(await listRepoFiles(found.repo, found.conn.branch)).find(file => file.path === path);
      if (!image) return false;
      // Refused before it is saved, so that the icon from before stays.
      await drawIcon(path, await readRepoBlob(found.repo, image.blob));
    }
    await this.db`UPDATE project_connections SET icon_path = ${path} WHERE project = ${project}`;
    await this.refresh(project, session);
    return true;
  }

  /** An image by the hash of its file: the icon in use from the bucket, any other one, or a lost one, from Git. */
  async picture(project: string, blob: string, path: string, session?: SessionRecord): Promise<Uint8Array | undefined> {
    const [used] = await this.db`SELECT path FROM project_icons WHERE project = ${project} AND blob = ${blob}` as { path: string }[];
    const kept = used && await this.pictures?.read(keyOf(project, blob));
    if (kept) return kept;
    const name = used?.path ?? path, found = IMAGE.test(name) && await this.repository(project, session);
    if (!found) return;
    const { picture } = await drawIcon(name, await readRepoBlob(found.repo, blob, LARGEST));
    if (used) await this.pictures?.write(keyOf(project, blob), picture);
    return picture;
  }

  /** Apps nobody has looked for an icon in yet, such as those from before there were icons. */
  async catchUp() {
    if (!this.pictures) return;
    const waiting = await this.db`SELECT project FROM project_connections WHERE icon_checked_at IS NULL ORDER BY project LIMIT 5` as { project: string }[];
    for (const { project } of waiting) await this.refresh(project).catch(cause => this.failed(project, cause));
  }

  /** An app without its icon still works, so nothing waits for one and a failure is only noted. */
  failed(project: string, cause: unknown) { console.error(`Could not look for the icon of ${project}:`, cause instanceof Error ? cause.message : cause); }
}

const keyOf = (project: string, blob: string) => `icons/${project}/${blob}.webp`;
