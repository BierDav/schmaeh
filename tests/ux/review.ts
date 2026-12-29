/** Review the ambiguous examples in Schmäh's own interface, including the last item and Undo. */
import assert from "node:assert/strict";
import { launchBrowser, quiet, watch } from "./browser";
import { startFakes } from "./fakes";
import { seed, seedInterface } from "./seed";
import { admin, cookieFor, migrate, repoRoot, startApp, startPostgres } from "./stack";

const pg = await startPostgres(), fakes = startFakes();
await admin(pg, db => db.unsafe("CREATE DATABASE review"));
const databaseUrl = pg.url("review");
migrate(repoRoot, databaseUrl);
const app = await startApp({ root: repoRoot, databaseUrl, fakes: fakes.url });
const browser = await launchBrowser();
try {
  await seed(app, fakes);
  await seedInterface(app, repoRoot);
  await admin(pg, async db => {
    await db`INSERT INTO project_connections (project, provider, host, owner, repo, branch, default_locale, default_channel)
      VALUES ('schmaeh', 'gitea', ${fakes.url}, 'resi', 'schmaeh', 'main', 'de-AT', 'stable') ON CONFLICT DO NOTHING`;
    await db`UPDATE drafts SET origin = 'ai', checked_at = NULL, checked_by = NULL, concern = 'english'
      WHERE project = 'schmaeh' AND locale = 'de-AT' AND key IN ('formNamed', 'versionBy', 'versionAi')`;
  }, "review");
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", colorScheme: "dark" });
  context.setDefaultTimeout(5000);
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route: any) => route.abort());
  const [name, value] = cookieFor("resi").split("=");
  await context.addCookies([{ name, value, url: app.url }]);
  const page = await context.newPage();
  await page.clock.install();
  watch(page);
  const errors: Error[] = [];
  page.on("pageerror", (e: Error) => errors.push(e));
  const button = (label: string) => page.getByRole("button", { name: label, exact: true });
  const selected = () => page.locator(".row[aria-current]").getAttribute("data-text");
  const row = (key: string) => page.locator(`[data-text="${key}"]`);
  const field = page.locator(".desk textarea");
  const shot = async (label: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + label + ".png" });
  };
  await page.goto(app.url + "/p/schmaeh/de-AT?show=look");
  await quiet(page);
  const toast = page.locator(".toast:not([inert])");
  const usage = page.locator(".sketch .usage");
  assert.match(await usage.innerText(), /plural category/);
  assert.equal(await field.inputValue(), "Form „wenige“");
  assert.equal(await page.locator(".sources dd").first().innerText(), "Form “few”");
  await shot("form");
  await button("Sounds right").click();
  await quiet(page, 350);
  assert.equal(await row("formNamed").count(), 0);
  assert.equal(await selected(), "versionAi");
  assert.match(await toast.innerText(), /wenige/);
  const box = await toast.boundingBox();
  assert.ok(box.x + box.width > 1400 && box.y + box.height > 860);
  assert.equal(await toast.evaluate((el: Element) => getComputedStyle(el).backgroundColor), "rgb(36, 45, 63)");
  await shot("toast");
  await toast.hover();
  await page.clock.fastForward(10_000);
  assert.ok(await toast.isVisible());
  assert.equal(await toast.locator("kbd").last().innerText(), "Z");
  await button("Undo").click();
  await quiet(page);
  assert.equal(await selected(), "formNamed");

  await row("versionAi").click();
  await page.keyboard.press("Enter");
  await quiet(page);
  assert.equal(await selected(), "versionBy");
  assert.equal(await row("versionAi").count(), 0);
  assert.equal(await field.inputValue(), "Anna, gestern");
  assert.match(await usage.innerText(), /who wrote/);
  await quiet(page, 300);
  await shot("credit");
  await toast.locator(".toast-action").focus();
  await page.mouse.move(1, 1);
  await page.clock.fastForward(10_000);
  assert.ok(await toast.isVisible());
  await page.keyboard.press("Escape");
  await page.locator(".toast").waitFor({ state: "detached" });
  await field.fill("Gestern von Anna");
  await page.locator(".trouble").waitFor();
  await field.fill("Von Anna, gestern");
  await button("Save and go on").click();
  await quiet(page);
  assert.equal(await selected(), "formNamed");
  assert.equal(await row("versionBy").count(), 0);
  const list = await app.api("/api/projects/schmaeh/texts/de-AT", "GET", undefined, "resi");
  assert.equal(list.texts.find((text: { key: string }) => text.key === "versionBy").value, "Von {{ name }}, {{ when }}");
  await button("Sounds right").click();
  await page.locator(".list .notice").waitFor();
  assert.equal(await field.count(), 0);
  await toast.filter({ hasText: /wenige/ }).waitFor();
  await button("Undo").click();
  await quiet(page);
  assert.equal(await selected(), "formNamed");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await quiet(page, 300);
  await shot("phone");
  await button("Sounds right").click();
  await page.locator(".list .notice").waitFor();
  await button("Undo").click();
  await quiet(page, 300);
  assert.equal(await field.inputValue(), "Form „wenige“");
  await shot("phone-undo");
  const phone = await toast.boundingBox();
  assert.ok(phone.x >= 0 && phone.x + phone.width <= 375 && phone.y + phone.height <= (await page.locator(".desk-actions").boundingBox()).y);
  await toast.locator(".toast-close").click();
  await page.locator(".toast").waitFor({ state: "detached" });
  await button("Sounds right").click();
  await quiet(page);

  // A long confirmation beside a long next text used to cover the next decision.
  await admin(pg, db => db`UPDATE drafts SET origin = 'ai', checked_at = NULL, concern = 'english'
    WHERE project = 'schmaeh' AND locale = 'de-AT' AND key IN ('aiWritingDone', 'sourceDetails')`, "review");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await page.route("**/texts/de-AT/check", async (route: any) => {
    await page.waitForTimeout(300);
    await route.continue();
  });
  await page.goto(app.url + "/p/schmaeh/de-AT?show=look");
  await button("Sounds right").click();
  await quiet(page, 350);
  assert.equal(await selected(), "sourceDetails");
  await shot("compact");
  const canAccept = () => button("Sounds right").evaluate((el: Element) => {
    const rect = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  });
  assert.ok(await canAccept());
  assert.ok(await page.locator(".desk-help").evaluate((el: Element) =>
    el.getBoundingClientRect().bottom <= document.querySelector(".desk-actions")!.getBoundingClientRect().top + 1));
  await page.setViewportSize({ width: 1024, height: 768 });
  await quiet(page);
  await shot("narrow");
  assert.ok(await canAccept());
  await page.clock.fastForward(10_000);
  await page.locator(".toast").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.stop();
  fakes.stop();
  pg.stop();
}
