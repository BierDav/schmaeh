/** Playwright from nixpkgs, and a user whose every action is counted. */
import { join } from "node:path";
import { nixpkgs } from "./stack";

// Playwright is not a dependency of this repository, so its types are not available here.
export type Page = any;
export type Locator = any;

export async function launchBrowser() {
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= nixpkgs("playwright-driver.browsers", "ffmpeg-1013").trim();
  const { chromium } = await import(join(nixpkgs("playwright-driver", "index.mjs"), "index.mjs"));
  return await chromium.launch();
}

/**
 * Waits until the page has had no request under way for a moment. The app's event stream stays open for good, so
 * Playwright's own "networkidle" would only ever time out.
 */
const watched = new WeakMap<Page, { open: Set<unknown>; last: number }>();
export function watch(page: Page) {
  if (watched.has(page)) return;
  const state = { open: new Set<unknown>(), last: Date.now() };
  watched.set(page, state);
  const stream = (request: any) => request.resourceType() === "eventsource" || request.url().endsWith("/events");
  page.on("request", (request: any) => { if (!stream(request)) { state.open.add(request); state.last = Date.now(); } });
  for (const end of ["requestfinished", "requestfailed"]) page.on(end, (request: any) => { state.open.delete(request); state.last = Date.now(); });
}
export async function quiet(page: Page, calm = 120, limit = 5000) {
  watch(page);
  const state = watched.get(page)!;
  const start = Date.now();
  while (Date.now() - start < limit && (state.open.size || Date.now() - Math.max(state.last, start) < calm)) await page.waitForTimeout(20);
}

export const mod = process.platform === "darwin" ? "Meta" : "Control";

export class User {
  readonly steps: string[] = [];
  readonly penalties: string[] = [];
  cost = 0;
  private screen = "";

  constructor(readonly page: Page, private readonly screenOf: (page: Page) => Promise<string>) { watch(page); }

  /** The first screen is free. */
  async arrive() {
    await this.settle();
    this.screen = await this.screenOf(this.page);
    this.steps.push(`(start: ${this.screen})`);
  }

  private count(what: string) {
    this.cost++;
    this.steps.push(what);
  }

  private async settle() {
    await quiet(this.page);
  }

  async look() {
    await this.settle();
    const now = await this.screenOf(this.page);
    if (now !== this.screen) {
      this.screen = now;
      this.count(`  screen: ${now}`);
    }
  }

  async click(target: Locator, what: string) {
    await target.click({ timeout: 4000 });
    this.count(`click ${what}`);
    await this.look();
  }

  async fill(target: Locator, text: string, what: string) {
    await target.fill(text, { timeout: 4000 });
    this.count(`fill ${what}: ${text.slice(0, 40)}`);
    await this.look();
  }

  /** Types into whatever has the focus. */
  async type(text: string, what: string) {
    await this.page.keyboard.type(text);
    this.count(`type ${what}: ${text.slice(0, 40)}`);
    await this.look();
  }

  async press(key: string, what: string, times = 1) {
    for (let i = 0; i < times; i++) {
      await this.page.keyboard.press(key);
      this.count(`press ${key} (${what})`);
      await this.look();
    }
  }

  /** Presses [key] until [there] holds; every press counts. */
  async pressUntil(key: string, there: () => Promise<boolean>, what: string, limit = 60) {
    for (let i = 0; i < limit; i++) {
      if (await there()) return;
      await this.press(key, what);
    }
    throw new Error(`Never got to ${what}`);
  }

  penalty(applies: boolean, why: string) {
    if (!applies || this.penalties.includes(why)) return;
    this.penalties.push(why);
    this.cost += 10;
    this.steps.push(`+10 ${why}`);
  }

  async text(): Promise<string> {
    return (await this.page.locator("body").innerText()).replace(/\s+/g, " ");
  }
}

export class Impossible extends Error {}
