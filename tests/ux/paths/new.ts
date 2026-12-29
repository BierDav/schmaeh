/** The tasks in the redesigned UI. */
import { mod, type User } from "../browser";
import { byHand, corrections, place, styrian, wrong, type Paths, type World } from "../tasks";

const editor = (page: any) => page.locator(".desk textarea").first();
const english = async (page: any) => (await page.locator(".desk .sources dd").first().innerText()).trim();
const language = (page: any, project: string, name: string) => page.locator(`.rail-level:not([hidden]) a[href^="/p/${project}/"]`, { hasText: name });
/** The menu shows all apps or one app with its languages. From one app to another it goes by the name of the app, which lists the others. */
async function open(user: User, project: string, name: string) {
  const { page } = user, app = page.locator(`.rail-level:not([hidden]) a[href="/p/${project}"]`);
  if (!await language(page, project, name).count()) {
    if (await app.count()) await user.click(app, project);
    else {
      await user.click(page.locator(".rail-app button"), "another app");
      await user.click(page.locator(".found button", { hasText: new RegExp(project, "i") }).first(), project);
    }
  }
  await user.click(language(page, project, name), name);
}
const save = (page: any) => page.locator(".desk button[type=submit]");

/** After saving, the UI has to say that the text is live, and it has to be true. */
async function saidLive(world: World, project: string, locale: string, key: string, value?: string) {
  const { user } = world;
  user.penalty(!/\blive\b/i.test(await user.page.locator(".toast:not([inert])").innerText().catch(() => "")), "does not say that a saved text is live");
  if (value) user.penalty(await world.live(project, locale, key) !== value, "says a text is live although it is not");
}

const paths: Paths = {
  async screenOf(page) {
    return await page.evaluate(() => {
      const path = decodeURIComponent(location.pathname);
      const base = document.querySelector(".signin") ? "sign-in" : path === "/" && document.querySelector(".connect") ? "/connect" : path;
      return base + (document.querySelector(".voice.fresh") ? " + try" : "") + (document.querySelector("dialog[open]") ? " + dialog" : "") + (document.querySelector(".round .notice") ? " + end" : "");
    });
  },
  tasks: {
    async 1({ user }) {
      const { page } = user;
      await user.click(page.locator(".signin a"), "Sign in");
      await user.click(page.locator("button.repo", { hasText: "kellerkino" }), "kellerkino");
      if (await page.locator('.connect-form .chip[aria-pressed="true"]').innerText() !== "Austrian German") throw new Error("German is not chosen already");
      user.penalty(!/AI writes.*go live/i.test(await page.locator(".connect-form").innerText()), "starts AI without saying so");
      await user.click(page.getByRole("button", { name: "Connect and translate" }), "Connect and translate");
    },
    async 2({ user }) {
      const { page } = user;
      await page.route("**/api/workspace", async (route: any) => { await Bun.sleep(700); await route.continue(); });
      await page.reload({ waitUntil: "commit" });
      await page.waitForTimeout(450);
      user.penalty(/nothing needs you|connect your first|which app should/i.test(await user.text()), "says there are no projects while they are loading");
      await page.waitForTimeout(500);
      await user.look();
      const item = async (project: string, name: string) => (await page.locator(".item", { hasText: project }).filter({ hasText: name }).allInnerTexts()).join(" ").replace(/\s+/g, " ");
      for (const [project, name, fact] of [["Werkstatt", "Austrian German", /could not write 40 texts/], ["Hofladen", "Viennese", /300 texts are missing/], ["Hofladen", "Austrian German", /1 of them is still missing/], ["Stammtisch", "", /nobody has fetched/]] as const) {
        if (!fact.test(await item(project, name))) throw new Error(`Never saw ${fact}`);
      }
    },
    async 3(world) {
      const { user } = world, { page } = user;
      await user.click(page.locator(".rail-find"), "Search");
      await user.fill(page.getByRole("combobox"), wrong.seen, "search");
      await page.waitForTimeout(250);
      await user.click(page.locator(".found button").first(), "the text");
      if (await editor(page).inputValue() !== wrong.seen) throw new Error("Another text was found");
      await user.fill(editor(page), wrong.right, "the right text");
      await user.click(save(page), "Save");
      await saidLive(world, "hofladen", "de-AT", wrong.key, wrong.right);
    },
    async 4(world) {
      const { user } = world, { page } = user;
      await user.press(`${mod}+k`, "search");
      await user.type("viennese", "place");
      await user.press("ArrowDown", "“write what is missing”");
      await user.press("Enter", "write what is missing");
      for (let i = 0; i < 10; i++) {
        const key = new URL(page.url()).searchParams.get("text") ?? "";
        if (!await editor(page).evaluate((el: Element) => el === document.activeElement)) throw new Error(`Text ${i + 1} is not ready for typing`);
        await user.type(byHand(await english(page)), key || "text");
        await user.press(`${mod}+Enter`, "save, next");
        await saidLive(world, "hofladen", "de-AT-x-wien", key);
      }
    },
    async 5(world) {
      const { user } = world, { page } = user;
      await user.click(page.locator(".calm li", { hasText: "Hofladen" }).getByRole("link", { name: "Read them" }), "Read them");
      const listed: string[] = await page.locator("[data-text]").evaluateAll((rows: Element[]) => rows.map(row => row.getAttribute("data-text")));
      const rows = await world.db`SELECT key FROM drafts WHERE project = 'hofladen' AND locale = 'de-AT' AND origin = 'ai' AND updated_at > now() - interval '30 hours'` as { key: string }[];
      const since = rows.map(row => row.key);
      if (listed.length !== since.length || listed.some(key => !since.includes(key))) throw new Error("The list is not exactly what AI wrote since yesterday");
      if (!/AI wrote these.*yesterday/i.test(await user.text())) throw new Error("Nothing says whose texts these are and from when");
      for (const { key, ai, right } of corrections) {
        await user.click(page.locator(`[data-text="${key}"]`), ai);
        if (await editor(page).inputValue() !== ai) throw new Error(`${key} does not say ${ai}`);
        await user.fill(editor(page), right, "correction");
        await user.click(save(page), "Save");
        await saidLive(world, "hofladen", "de-AT", key, right);
      }
    },
    async 6({ user }) {
      const { page } = user;
      await user.click(page.locator(".rail-level:not([hidden]) a", { hasText: "Hofladen" }), "Hofladen");
      await user.click(page.locator(".rail-level:not([hidden])").getByRole("link", { name: "Add a language" }), "Add a language");
      await user.fill(page.getByLabel("Language or country"), "styrian", "search");
      if (!/Griaß di, Anna/.test(await page.locator(".preset").innerText())) throw new Error("Nothing shows how Styrian sounds");
      await user.press("Enter", "try it on Hofladen");
      if (!await page.locator(".trial .scene .sk").count()) throw new Error("Nothing shows how Hofladen sounds in Styrian");
      const form = page.locator(".voice-form");
      await user.fill(form.getByLabel("How it sounds"), styrian.instructions, "instructions");
      for (const [i, [from, to]] of Object.entries(styrian.glossary).entries()) {
        await user.fill(form.getByLabel(`English word ${i + 1}`), from, "word");
        await user.fill(form.getByLabel(`Translation of word ${i + 1}`), to, "its translation");
      }
      const add = page.locator("form.voice button[type=submit]");
      user.penalty(!/AI write \d+ texts/.test(await add.innerText()) || !/go live/.test(await page.locator("form.voice").innerText()), "saving a language starts AI without saying so");
      await user.click(add, "Add Styrian");
    },
    async 7({ user }) {
      const { page } = user;
      const item = page.locator(".item", { hasText: "Werkstatt" });
      if (!/AI service did not answer/.test(await item.innerText())) throw new Error("No reason shown");
      await user.click(item.getByRole("button", { name: "Try again" }), "Try again");
    },
    async 8(world) {
      const { user } = world, { page } = user;
      const missing = () => page.locator(".chip", { hasText: "Missing" });
      await open(user, "hofladen", "Viennese");
      await user.click(missing(), "Missing");
      const key = new URL(page.url()).searchParams.get("text") ?? await page.locator(".row[aria-current]").getAttribute("data-text");
      const text = byHand(await english(page));
      await user.fill(editor(page), text.slice(0, 6), "half a text");
      await open(user, "werkstatt", "Austrian German");
      user.penalty(/there are no texts/i.test(await user.text()), "says Werkstatt has no texts after switching");
      await user.click(missing(), "Missing");
      await user.fill(editor(page), byHand(await english(page)), "Werkstatt text");
      await user.click(save(page), "Save");
      await saidLive(world, "werkstatt", "de-AT", "");
      await open(user, "hofladen", "Viennese");
      if (await page.locator(".row[aria-current]").getAttribute("data-text") !== key) throw new Error("Came back to another text");
      user.penalty(await editor(page).inputValue() !== text.slice(0, 6), "lost the half-typed text");
      await user.fill(editor(page), text, "whole text");
      await user.click(save(page), "Save");
    },
    async 9(world) {
      const { user } = world, { page } = user;
      await user.click(page.locator(".rail-find"), "Search");
      await user.fill(page.getByRole("combobox"), place.english, "search");
      await page.waitForTimeout(250);
      await user.click(page.locator(".found button", { hasText: place.german }).first(), "the text");
      const shows = async (where: any) => await where.locator(".desk .sources dd").first().innerText().catch(() => "") === place.english && await editor(where).inputValue() === place.german;
      const check = async (where: any, how: string) => { await where.waitForTimeout(200); if (!await shows(where)) throw new Error(`${how} shows something else`); };
      await check(page, "the search");
      await page.reload();
      await user.look();
      await check(page, "reload");
      await user.click(page.locator(".rail .brand"), "somewhere else");
      await page.goBack();
      user.cost++;
      user.steps.push("press Back");
      await user.look();
      await check(page, "Back");
      const tab = await world.newTab(page.url());
      await check(tab, "the copied link");
    },
    async 10({ user }) {
      const { page } = user;
      await open(user, "gipfelbuch", "Tyrolean");
      const before = await editor(page).inputValue();
      await user.fill(editor(page), `${before} Halb`, "half a text");
      await user.click(page.locator(".rail .brand"), "Today");
      if (!(await page.locator(".unfinished").innerText()).includes("Halb")) throw new Error("Today does not offer to go on");
      await open(user, "gipfelbuch", "Tyrolean");
      user.penalty(await editor(page).inputValue() !== `${before} Halb`, "lost the half-typed text");
      await user.click(page.locator(".place .menu > summary"), "menu");
      await user.click(page.getByRole("button", { name: "Remove this language" }), "Remove this language");
      user.penalty(!await page.locator("dialog[open]").count(), "removes a language with neither confirmation nor undo");
      await user.click(page.locator("dialog[open] button[type=submit]"), "Remove");
      user.penalty(await language(page, "gipfelbuch", "Tyrolean").count() > 0, "says the language is removed while it is still listed");
      await user.click(page.locator(".toast button", { hasText: "Bring it back" }), "Bring it back");
    },
  },
};
export default paths;
