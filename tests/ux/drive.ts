/**
 * Lets reviewers use a running app from the command line, each with a browser, server and database of
 * their own. `bun tests/ux/drive.ts serve OUT NAME=ROOT…` keeps running and writes one command per
 * session to OUT/NAME/app. Reviewers get only that command and what it prints.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchBrowser } from "./browser";
import { startFakes } from "./fakes";
import { seed, seedInterface } from "./seed";
import { admin, build, cookieFor, migrate, startApp, startPostgres } from "./stack";

const help = `Use the app like a person. Commands:
  look                      what is on the screen, as an outline of roles and names
  shot NAME                 screenshot of the visible part; prints the file, open it to see the screen
  shot NAME full            screenshot of the whole page
  click ROLE NAME [N]       e.g. click button "Save"; N picks the Nth match (from 1)
  click-text TEXT [N]       click the element with this text
  click-at X Y              click at a point of the screenshot
  fill NAME TEXT            fill the field with this label or placeholder
  select NAME OPTION        choose in the drop-down field with this label
  type TEXT                 type into the focused field
  press KEY [N]             Tab, Enter, Escape, ArrowDown, Meta+Enter, Alt+z, j … N times
  open PATH | back | forward | reload | url
  scroll PIXELS             positive is down
  size desktop|phone        1280×800 or 390×844
  theme light|dark
  wait MS
  signed-out                forget the login (open / afterwards)`;

async function serve(out: string, sessions: string[]) {
  const pg = await startPostgres();
  const browser = await launchBrowser();
  for (const item of sessions) {
    const [name, rootArg] = item.split("=") as [string, string];
    const root = resolve(rootArg);
    const fakes = startFakes(0, { aiDelay: 900 });
    build(root);
    const database = name.replace(/\W/g, "_").toLowerCase();
    await admin(pg, db => db.unsafe(`CREATE DATABASE "${database}"`));
    migrate(root, pg.url(database));
    const app = await startApp({ root, databaseUrl: pg.url(database), fakes: fakes.url });
    await seed(app, fakes);
    await seedInterface(app, root);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-GB", colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
    context.setDefaultTimeout(4000);
    const [cookie, value] = cookieFor("resi").split("=");
    await context.addCookies([{ name: cookie, value, url: app.url }]);
    const page = await context.newPage();
    let dialog = "";
    page.on("dialog", (event: any) => { dialog = `A browser dialog said “${event.message()}” and was accepted.`; void event.accept(); });
    await page.goto(app.url);
    const dir = resolve(out, name);
    mkdirSync(dir, { recursive: true });

    const act = async (args: string[]): Promise<string> => {
      const [command, a = "", b = "", c = ""] = args;
      const nth = (n: string) => Math.max(0, Number(n || 1) - 1);
      switch (command) {
        case "look": return (await page.locator("body").ariaSnapshot()).slice(0, 14_000);
        case "shot": {
          const file = join(dir, `${a.replace(/\W+/g, "-") || "screen"}.png`);
          await page.screenshot({ path: file, fullPage: b === "full" });
          return file;
        }
        case "click": await page.getByRole(a, { name: b }).nth(nth(c)).click(); break;
        case "click-text": await page.getByText(a).nth(nth(b)).click(); break;
        case "click-at": await page.mouse.click(Number(a), Number(b)); break;
        case "select": {
          const field = page.getByRole("combobox", { name: a }).first();
          if (await field.evaluate((el: Element) => el.matches("select"))) await field.selectOption({ label: b });
          else {
            await field.click();
            await page.getByRole("option", { name: b, exact: true }).click();
          }
          break;
        }
        case "fill": {
          const labelled = page.getByLabel(a), placed = page.getByPlaceholder(a);
          await (await labelled.count() ? labelled : placed).first().fill(b);
          break;
        }
        case "type": await page.keyboard.type(a); break;
        case "press": for (let i = 0; i < Number(b || 1); i++) await page.keyboard.press(a); break;
        case "open": await page.goto(new URL(a, app.url).href); break;
        case "back": await page.goBack(); break;
        case "forward": await page.goForward(); break;
        case "reload": await page.reload(); break;
        case "url": break;
        case "scroll": await page.mouse.wheel(0, Number(a)); break;
        case "size": await page.setViewportSize(a === "phone" ? { width: 390, height: 844 } : { width: 1280, height: 800 }); break;
        case "theme": await page.emulateMedia({ colorScheme: a === "dark" ? "dark" : "light" }); break;
        case "wait": await page.waitForTimeout(Math.min(Number(a), 20_000)); break;
        case "signed-out": await context.clearCookies(); break;
        default: return help;
      }
      await page.waitForTimeout(350);
      const said = dialog;
      dialog = "";
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el && el !== document.body ? `${el.tagName.toLowerCase()} “${(el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).placeholder || "").trim().slice(0, 60)}”` : "nothing";
      });
      return `ok. ${said}Address: ${page.url().replace(app.url, "")} Focus: ${focus}`;
    };
    const control = Bun.serve({
      hostname: "127.0.0.1", port: 0, idleTimeout: 60,
      async fetch(request) {
        try { return new Response(await act(await request.json() as string[])); } catch (cause) {
          return new Response(`Did not work: ${cause instanceof Error ? cause.message.split("\n").slice(0, 6).join("\n") : cause}`);
        }
      },
    });
    writeFileSync(join(dir, "app"), `#!/usr/bin/env bash\nexec bun -e 'console.log(await (await fetch("http://127.0.0.1:${control.port}", { method: "POST", body: JSON.stringify(process.argv.slice(1)) })).text())' -- "$@"\n`);
    chmodSync(join(dir, "app"), 0o755);
    console.log(`${name} ready: ${join(dir, "app")} (${app.url})`);
  }
  console.log("ALL READY");
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
}

const [command, out, ...sessions] = process.argv.slice(2);
if (command === "serve" && out && sessions.length) await serve(out, sessions);
else console.log("bun tests/ux/drive.ts serve OUT NAME=ROOT…");
