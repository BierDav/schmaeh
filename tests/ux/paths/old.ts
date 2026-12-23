/** The tasks in the UI as it was before the redesign (commit e412a37). */
import { Impossible, mod } from "../browser";
import { byHand, corrections, place, styrian, wrong, type Paths, type World } from "../tasks";

const pick = (page: any, project: string) => page.locator(".project-option", { hasText: project }).first();
const tab = (page: any, name: string) => page.locator(".header-tab", { hasText: name });
const pill = (page: any, name: string) => page.locator(".locale-pill", { hasText: name });

async function open(world: World, project: string) {
  const { user } = world;
  await user.click(user.page.locator(".project-trigger"), "project menu");
  await user.click(pick(user.page, project), project);
}

/** Saving a language starts an agent; does the form say so? */
async function saveLanguage({ user }: World) {
  const form = await user.page.locator(".lang-form").innerText();
  user.penalty(!/starts?\b|and translate|will translate/i.test(form), "saving a language starts AI without saying so");
  await user.click(user.page.getByRole("button", { name: "Save language" }), "Save language");
}

async function saidDraft(world: World, project: string, locale: string, key: string, value: string) {
  const text = await world.user.text();
  world.user.penalty(/saved draft/i.test(text) && await world.live(project, locale, key) === value, "says “Saved draft” although the text is live");
}

const paths: Paths = {
  async screenOf(page) {
    return await page.evaluate(() => {
      const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() ?? "";
      const base = document.querySelector(".account-page") ? "account"
        : document.querySelector(".wizard") ? `wizard ${text(".wizard-steps [data-active]")}`
        : document.querySelector(".projects-empty-card") ? "start"
        : `${text(".project-trigger-name")} ${text(".header-tab[data-active]")}`;
      return base + (document.querySelector(".inspector-drawer") ? " + agent drawer" : "");
    });
  },
  tasks: {
    async 1(world) {
      const { user } = world, { page } = user;
      await user.click(page.locator("main .auth-link"), "Sign in");
      await user.click(page.locator("main").getByRole("button", { name: "Connect repository" }), "Connect repository");
      await user.click(page.getByRole("button", { name: "Load repositories" }), "Load repositories");
      await user.click(page.locator(".repo-item", { hasText: "kellerkino" }), "kellerkino");
      await user.click(page.getByRole("button", { name: "Save connection" }), "Save connection");
      await user.click(page.locator(".sync-banner button"), "Sync from Git");
      await user.click(page.getByRole("button", { name: "+ Add language" }), "Add language");
      await user.click(page.locator(".preset-chip").first(), "Austrian German preset");
      await saveLanguage(world);
    },
    async 2({ user }) {
      const { page } = user;
      await page.route("**/api/connections", async (route: any) => { await Bun.sleep(700); await route.continue(); });
      await page.reload({ waitUntil: "commit" });
      await page.waitForTimeout(450);
      user.penalty(/No connected repositories yet/.test(await user.text()), "says there are no projects while they are loading");
      await user.look();
      const seen: string[] = [await user.text()];
      for (const project of ["werkstatt", "gipfelbuch", "hofladen"]) {
        await user.click(page.locator(".project-trigger"), "project menu");
        await user.click(pick(page, project), project);
        seen.push(await user.text());
      }
      const all = seen.join(" ");
      for (const fact of [/No catalog synced yet/, /40 missing/, /300 missing/, /\b1 missing/]) if (!fact.test(all)) throw new Error(`Never saw ${fact}`);
    },
    async 3(world) {
      const { user } = world;
      await open(world, "hofladen");
      await user.click(tab(user.page, "Translations"), "Translations");
      await user.fill(user.page.locator(".search input"), wrong.seen, "search");
      if (/No messages match/.test(await user.text())) throw new Impossible("search does not look at translations");
    },
    async 4(world) {
      const { user } = world, { page } = user;
      const focused = (selector: string, text?: string) => async () => await page.evaluate(([s, t]: [string, string | undefined]) => {
        const el = document.activeElement;
        return Boolean(el?.matches(s) && (!t || el.textContent?.includes(t)));
      }, [selector, text]);
      await user.pressUntil("Tab", focused(".project-trigger"), "project menu");
      await user.press("Enter", "open menu");
      await user.pressUntil("Tab", focused(".project-option", "hofladen"), "hofladen");
      await user.press("Enter", "choose hofladen");
      await user.pressUntil("Tab", focused(".header-tab", "Translations"), "Translations tab");
      await user.press("Enter", "Translations");
      await user.pressUntil("Tab", focused(".locale-pill", "Viennese"), "Viennese");
      await user.press("Enter", "Viennese");
      await user.pressUntil("Tab", focused(".filters input"), "filters");
      await user.press("ArrowRight", "Missing");
      await user.pressUntil("Tab", focused(".row textarea"), "first text");
      for (let i = 0; i < 10; i++) {
        const row = page.locator(".row:focus-within");
        const key = await row.getAttribute("data-key");
        const text = byHand((await row.locator(".source p").innerText()).trim());
        await user.type(text, key);
        await user.press(`${mod}+Enter`, "save, next");
        await saidDraft(world, "hofladen", "de-AT-x-wien", key, text);
      }
    },
    async 5(world) {
      const { user } = world;
      await open(world, "hofladen");
      await user.click(tab(user.page, "Translations"), "Translations");
      const text = await user.text();
      if (!/yesterday|\bby AI\b|since/i.test(text)) throw new Impossible("nothing tells AI texts from others, or when they were written");
      void corrections;
    },
    async 6(world) {
      const { user } = world, { page } = user;
      await open(world, "hofladen");
      await user.click(page.getByRole("button", { name: "+ Add language" }), "Add language");
      const field = (label: string) => page.locator(".lang-form label", { hasText: label }).locator("input, textarea");
      await user.fill(field("BCP-47"), "de-AT-x-steir", "tag");
      await user.fill(field("Display name"), styrian.name, "name");
      await user.fill(field("Parent"), "de-AT", "parent");
      await user.fill(field("Dialect & tone"), styrian.instructions, "instructions");
      await user.fill(field("Glossary"), Object.entries(styrian.glossary).map(([a, b]) => `${a} = ${b}`).join("\n"), "glossary");
      await saveLanguage(world);
    },
    async 7(world) {
      const { user } = world, { page } = user;
      await open(world, "werkstatt");
      await user.click(tab(page, "Agents"), "Agents");
      const row = page.locator(".agent-row").first();
      user.penalty(/completed/i.test(await row.innerText()), "calls an agent completed that translated nothing");
      await user.click(row.getByRole("button", { name: "Inspect" }), "Inspect");
      if (!/503/.test(await user.text())) throw new Error("No reason shown");
      await user.click(page.locator(".inspector-drawer").getByRole("button", { name: "Close" }), "Close");
      await user.click(tab(page, "Overview"), "Overview");
      await user.click(page.locator(".locale-card").getByRole("button", { name: "Translate remaining" }), "Translate remaining");
    },
    async 8(world) {
      const { user } = world, { page } = user;
      const toViennese = async () => {
        await user.click(pill(page, "Viennese"), "Viennese");
        await user.click(page.locator(".filters label", { hasText: "Missing" }), "Missing");
      };
      await open(world, "hofladen");
      await user.click(tab(page, "Translations"), "Translations");
      await toViennese();
      const first = page.locator(".row").first();
      const key = await first.getAttribute("data-key");
      const text = byHand((await first.locator(".source p").innerText()).trim());
      await user.fill(first.locator("textarea"), text.slice(0, 6), "half a text");
      await open(world, "werkstatt");
      user.penalty(/no translatable messages/i.test(await user.text()), "says Werkstatt has no texts after switching");
      await user.click(tab(page, "Translations"), "Translations");
      await user.click(page.locator(".filters label", { hasText: "Missing" }), "Missing");
      const other = page.locator('.row[data-state="missing"]').first();
      await user.fill(other.locator("textarea"), byHand((await other.locator(".source p").innerText()).trim()), "Werkstatt text");
      await user.click(other.getByRole("button", { name: "Save" }), "Save");
      user.penalty(/saved draft/i.test(await user.text()), "says “Saved draft” although the text is live");
      await open(world, "hofladen");
      await user.click(tab(page, "Translations"), "Translations");
      await toViennese();
      const again = page.locator(`.row[data-key="${key}"]`);
      user.penalty(await again.locator("textarea").inputValue() === "", "lost the half-typed text");
      await user.fill(again.locator("textarea"), text, "whole text");
      await user.click(again.getByRole("button", { name: "Save" }), "Save");
    },
    async 9(world) {
      const { user } = world, { page } = user;
      await open(world, "hofladen");
      await user.click(tab(page, "Translations"), "Translations");
      await user.fill(page.locator(".search input"), place.english, "search");
      const shows = async (where: any) => (await where.locator("body").innerText()).includes(place.english);
      await page.reload();
      await user.look();
      if (!await shows(page)) throw new Impossible("reload goes to Overview, there is no address to copy");
    },
    async 10(world) {
      const { user } = world, { page } = user;
      await open(world, "gipfelbuch");
      await user.click(tab(page, "Translations"), "Translations");
      const row = () => page.locator(".row").nth(2).locator("textarea");
      const before = await row().inputValue();
      await user.fill(row(), `${before} Halb`, "half a text");
      await user.click(tab(page, "Overview"), "Overview");
      await user.click(tab(page, "Translations"), "Translations");
      if (await row().inputValue() === before) {
        user.penalty(true, "lost the half-typed text");
        await user.fill(row(), `${before} Halb`, "half a text again");
      }
      await user.click(tab(page, "Settings"), "Settings");
      await user.click(page.locator(".settings-locale-list li", { hasText: "Tyrolean" }).getByRole("button", { name: "Remove" }), "Remove");
      const after = await user.text();
      user.penalty(!/undo|are you sure/i.test(after) && !await page.locator("dialog[open], [role=alertdialog]").count(), "removes a language with neither confirmation nor undo");
      user.penalty(/Removed de-AT-x-tirol/.test(after) && await page.locator(".settings-locale-list li", { hasText: "de-AT-x-tirol" }).count() > 0, "says the language is removed while it is still listed");
      await user.click(tab(page, "Overview"), "Overview");
      await user.click(page.getByRole("button", { name: "+ Add language" }), "Add language");
      const field = (label: string) => page.locator(".lang-form label", { hasText: label }).locator("input, textarea");
      await user.fill(field("BCP-47"), "de-AT-x-tirol", "tag");
      await user.fill(field("Display name"), "Tyrolean", "name");
      await user.fill(field("Parent"), "de-AT", "parent");
      await user.fill(field("Dialect & tone"), "Tyrolean, but a guest from Vienna still understands it.", "instructions");
      await saveLanguage(world);
    },
  },
};
export default paths;
