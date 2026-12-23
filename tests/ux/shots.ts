/** Screenshots of the main screens at desktop and phone width, light and dark. */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { launchBrowser, quiet, watch } from "./browser";
import { startFakes } from "./fakes";
import { seed } from "./seed";
import { seedMany } from "./seed-many";
import { admin, cookieFor, migrate, repoRoot, startApp, startPostgres } from "./stack";

export type Screens = Record<string, (page: any, goto: (path: string) => Promise<void>) => Promise<void>>;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string", default: repoRoot }, ui: { type: "string", default: "new" }, only: { type: "string" },
    modes: { type: "string", default: "desktop-light,desktop-dark,phone-light,phone-dark" }, full: { type: "boolean" }, many: { type: "boolean" },
  },
});
const out = resolve(positionals[0] ?? "/tmp/schmaeh-shots");
mkdirSync(out, { recursive: true });
const root = resolve(values.root);
const screens = (await import(`./paths/${values.ui}-screens`)).default as Screens;

const pg = await startPostgres();
const fakes = startFakes();
await admin(pg, db => db.unsafe("CREATE DATABASE shots"));
migrate(root, pg.url("shots"));
const app = await startApp({ root, databaseUrl: pg.url("shots"), fakes: fakes.url });
await seed(app, fakes);
if (values.many) await seedMany(app);
const browser = await launchBrowser();
await Promise.all(values.modes.split(",").map(async mode => {
  const [size, theme] = mode.split("-");
  await Promise.all(Object.entries(screens).map(async ([screen, go]) => {
    if (values.only && !values.only.split(",").includes(screen)) return;
    const context = await browser.newContext({
      viewport: size === "phone" ? { width: 390, height: 844 } : size === "wide" ? { width: 1760, height: 1000 } : size === "tablet" ? { width: 768, height: 1024 } : size === "small" ? { width: 1000, height: 760 } : { width: 1280, height: 800 },
      deviceScaleFactor: size === "phone" ? 2 : 1.5, colorScheme: theme, locale: "en-GB",
    });
    context.setDefaultTimeout(2500);
    const [name, value] = cookieFor("resi").split("=");
    await context.addCookies([{ name, value, url: app.url }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    page.on("console", (message: any) => { if (message.type() === "error") errors.push(message.text()); });
    try {
      const goto = async (path: string) => { watch(page); await page.goto(app.url + path); await quiet(page); };
      await go(page, goto);
      await page.waitForTimeout(350);
    } catch (cause) { errors.push(`could not get there: ${cause instanceof Error ? cause.message.split("\n")[0] : cause}`); }
    await page.screenshot({ path: `${out}/${screen}-${mode}.png`, fullPage: Boolean(values.full) });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) errors.push(`scrolls sideways by ${wide}px`);
    if (errors.length) console.log(`${screen} ${mode}: ${[...new Set(errors)].join(" | ")}`);
    await context.close();
  }));
}));
await browser.close();
await app.stop();
fakes.stop();
pg.stop();
console.log(out);
