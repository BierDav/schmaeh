/** A preset can be heard without reading app texts. Only the last step adds a language. */
import assert from "node:assert/strict";
import { launchBrowser, quiet, watch } from "./browser";
import { startFakes } from "./fakes";
import { seed } from "./seed";
import { admin, cookieFor, migrate, repoRoot, startApp, startPostgres } from "./stack";

const pg = await startPostgres(), fakes = startFakes();
await admin(pg, db => db.unsafe("CREATE DATABASE presets"));
const databaseUrl = pg.url("presets");
migrate(repoRoot, databaseUrl);
const app = await startApp({ root: repoRoot, databaseUrl, fakes: fakes.url });
const browser = await launchBrowser();
try {
  await seed(app, fakes);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-GB" });
  context.setDefaultTimeout(5000);
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route: any) => route.abort());
  const [name, value] = cookieFor("resi").split("=");
  await context.addCookies([{ name, value, url: app.url }]);
  const page = await context.newPage();
  watch(page);
  const errors: Error[] = [], requests: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(error));
  page.on("request", (request: any) => {
    const path = new URL(request.url()).pathname;
    if (request.resourceType() === "fetch" && (path.startsWith("/api/projects/") || path.startsWith("/api/presets/"))) requests.push(path);
  });
  const start = "/p/hofladen/new-language";
  async function visit(path: string) {
    await page.goto(app.url + path);
    await quiet(page);
  }
  const button = (label: string) => page.getByRole("button", { name: label, exact: true });
  const dialog = page.locator("dialog[open]");
  const find = page.getByLabel("Language or country");
  const instructions = page.locator(".voice-form").getByLabel("How it sounds");
  const languages = async () => (await app.api("/api/projects/hofladen/locales")).locales;
  const before = await languages();
  await visit(start);
  await find.fill("日本語");
  await page.locator(".preset h2", { hasText: "Japanese" }).waitFor();
  assert.equal(await page.locator(".preset .tries li").count(), 4);
  await find.fill("Klingon");
  await button("Make “Klingon”").click();
  assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(), "Klingon");
  assert.equal(await dialog.getByLabel("Starts from").count(), 0);
  await button("Cancel").click();
  await find.fill("styrian");
  await button("Make your own from this").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Friendly Styrian");
  await button("Warm").click();
  const voice = await dialog.getByLabel("How it sounds").inputValue();
  await page.keyboard.press("Escape");
  await visit("/");
  await page.locator(".unfinished a", { hasText: "Friendly Styrian" }).click();
  assert.equal(await dialog.getByLabel("How it sounds").inputValue(), voice);
  assert.equal(requests.length, 0);
  await button("Show examples").click();
  await dialog.locator(".tries li").last().waitFor();
  assert.equal(await dialog.locator(".tries li").count(), 4);
  await button("Save preset").click();
  await page.locator(".preset h2", { hasText: "Friendly Styrian" }).waitFor();
  assert.deepEqual(requests, ["/api/presets/try"]);
  const preset = (await app.api("/api/presets")).presets[0];
  assert.equal(preset.samples.length, 4);
  assert.equal(preset.instructions, voice);
  assert.deepEqual(await languages(), before);

  await button("Try it on Hofladen").click();
  await page.locator(".trial .scene").waitFor();
  assert.ok(requests.some(path => path.endsWith("/preview")));
  assert.deepEqual(await languages(), before);
  await instructions.fill("Only in Hofladen.");
  await visit(start + "?use=french");
  await instructions.fill("Keep the French draft too.");
  await visit("/");
  assert.equal(await page.locator(".unfinished a").count(), 2);
  await page.locator(".unfinished a", { hasText: "Friendly Styrian" }).click();
  assert.equal(await instructions.inputValue(), "Only in Hofladen.");
  await button("Add it without AI").click();
  await quiet(page);
  const added = (await languages()).find((item: any) => item.locale === preset.locale);
  assert.equal(added.instructions, "Only in Hofladen.");
  await visit("/settings");
  await button("Change").click();
  assert.equal(await dialog.getByLabel("How it sounds").inputValue(), voice);
  await dialog.getByLabel("Name", { exact: true }).fill("Friendly");
  await button("Save preset").click();
  await dialog.waitFor({ state: "hidden" });
  await button("Delete").click();
  await page.locator(".toast button", { hasText: "Undo" }).click();
  await page.locator(".own-presets li").waitFor();
  assert.equal(await page.locator(".own-presets h3").innerText(), "Friendly");
  assert.deepEqual((await languages()).find((item: any) => item.locale === preset.locale), added);

  // A voice is tried on whole screens. Looking at them from every side asks AI once.
  {
    const scene = page.locator(".trial .scene"), title = page.locator(".trial-heading h3"), about = page.locator(".trial-text");
    const previews = () => requests.filter(path => path.endsWith("/preview")).length;
    await visit(start + "?use=styrian");
    await scene.waitFor();
    const asked = previews(), styrian = await scene.innerText(), first = await title.innerText();
    await button("Austrian German").click();
    assert.notEqual(await scene.innerText(), styrian);
    await button("English").click();
    assert.match(await scene.innerText(), /the|you/i);
    await button("Styrian").click();
    assert.equal(await scene.innerText(), styrian);
    // Each text can be picked, also by keyboard, and says what the other two versions are.
    await scene.locator("button").first().focus();
    await page.keyboard.press("Enter");
    assert.equal(await scene.locator("[aria-current]").innerText(), await scene.locator("button").first().innerText());
    assert.deepEqual(await about.locator("dt").allInnerTexts(), ["Austrian German", "English"]);
    await button("Next screen").click();
    assert.notEqual(await title.innerText(), first);
    await button("Narrow screen").click();
    assert.ok((await scene.boundingBox()).width <= 257);
    assert.equal(previews(), asked);

    // Any text of the app can be tried, and trying again stays with it.
    await button("Find a text").click();
    // What the app says comes before what only the key says.
    await page.getByLabel("Search by wording or key").fill("basket");
    assert.match(await page.locator(".trial-find li").first().innerText(), /basket.*\n/i);
    await page.getByLabel("Search by wording or key").fill("basket empty");
    await page.keyboard.press("Enter");
    await quiet(page);
    assert.match(await title.innerText(), /Basket/);
    assert.equal(await scene.locator("[aria-current]").count(), 1);
    assert.equal(previews(), asked + 1);
    await page.locator(".term input").first().fill("basket");
    await page.locator(".term input").nth(1).fill("Körberl");
    await button("Try again").click();
    await quiet(page);
    assert.match(await title.innerText(), /Basket/);
    assert.match(await scene.innerText(), /Körberl/);

    // What AI did not do as told is one click away.
    await page.locator(".term input").nth(2).fill("Saturday");
    await page.locator(".term input").nth(3).fill("Sonnabend");
    await button("Try again").click();
    await quiet(page);
    await page.locator(".trial-odd").click();
    assert.match(await about.innerText(), /Sonnabend/);

    // "Start over" tries the voice of the preset, not the one that was just discarded.
    const words = async (act: () => Promise<void>) => { const [request] = await Promise.all([page.waitForRequest((item: any) => item.url().endsWith("/preview")), act()]); await quiet(page); return request.postDataJSON(); };
    await instructions.fill("Gone in a moment.");
    const sent = await words(() => button("Start over").click());
    assert.deepEqual([sent.instructions, sent.glossary], [await instructions.inputValue(), {}]);
    assert.doesNotMatch(sent.instructions, /Gone/);
    assert.equal(await page.locator(".sounds [data-stale]").count(), 0);

    // An answer AI leaves out is said to be missing, also where no other language stands in for it.
    fakes.control.aiLosses = 1;
    await visit(start + "?use=french");
    await scene.waitFor();
    await page.locator(".trial-all summary").click();
    assert.match(await page.locator(".trial-all").innerText(), /AI got this one wrong/);
    assert.match(await about.innerText(), /AI missed this text/);
    fakes.control.aiLosses = 0;

    // One answer that cannot be read is asked for again without a word. After the second, people hear about it and can try again.
    fakes.control.aiGarbled = 1;
    await visit(start + "?use=italian");
    await scene.waitFor();
    assert.deepEqual([fakes.control.aiGarbled, await page.getByText("The AI service sent something unusable.").count()], [0, 0]);
    fakes.control.aiGarbled = 2;
    await button("Try again").click();
    await page.getByText("The AI service sent something unusable.").waitFor();
    assert.equal(fakes.control.aiGarbled, 0);
    await button("Try again").click();
    await page.getByText("The AI service sent something unusable.").waitFor({ state: "detached" });

    // A draft for a language the app got elsewhere in the meantime can be let go.
    await instructions.fill("Nobody needs this any more.");
    await app.api("/api/projects/hofladen/locales/fr/describe", "PUT", { name: "French" });
    await visit(start + "?use=french");
    await button("Discard changes").click();
    await visit("/");
    assert.equal(await page.locator(".unfinished a", { hasText: "French" }).count(), 0);

    // Texts by people stay as they are, and a text that is not there is not tried.
    const viennese = "/api/projects/hofladen/locales/de-AT-x-wien/preview";
    const byHand = (await app.api("/api/projects/hofladen/texts/de-AT-x-wien")).texts.find((text: any) => text.origin === "human");
    const tried = await app.api(viennese, "POST", { focus: byHand.key });
    const sample = tried.screens[0].items.find((item: any) => item.text.key === byHand.key).text;
    assert.deepEqual([sample.kept, sample.then], [true, byHand.value]);
    await assert.rejects(app.api(viennese, "POST", { focus: "no.such.text" }));
  }

  // The list and the detail are separate screens here. Enter must show examples before trying them on the app.
  await page.setViewportSize({ width: 768, height: 1024 });
  await visit(start);
  await find.fill("Arabic");
  await find.press("Enter");
  await page.locator(".preset h2").waitFor();
  assert.ok(new URL(page.url()).searchParams.has("look"));
  await button("Try it on Hofladen").click();
  await page.locator(".trial .scene[dir=rtl]").waitFor();
  assert.equal(await page.locator(".voice mark").count(), 0);
  const margins = await page.locator(".voice-form").evaluate((el: HTMLElement) => {
    const { left, right } = el.getBoundingClientRect();
    return [left, document.documentElement.clientWidth - right];
  });
  assert.deepEqual(margins, [16, 16]);
  assert.deepEqual(errors, []);
  console.log("Language presets, drafts, settings, app preview and tablet layout passed.");
} finally {
  await browser.close();
  await app.stop();
  fakes.stop();
  pg.stop();
}
