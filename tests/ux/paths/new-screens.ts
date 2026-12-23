import type { Screens } from "../shots";

const screens: Screens = {
  today: async (_, goto) => goto("/"),
  texts: async (_, goto) => goto("/p/hofladen/de-AT"),
  text: async (_, goto) => goto("/p/hofladen/de-AT?text=basket.items"),
  viennese: async (_, goto) => goto("/p/hofladen/de-AT-x-wien?show=missing"),
  round: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look"); await page.waitForTimeout(400); },
  voice: async (page, goto) => { await goto("/p/hofladen/de-AT-x-wien/voice"); await page.getByRole("button", { name: "Show me" }).click(); await page.waitForTimeout(600); },
  newlanguage: async (_, goto) => goto("/p/hofladen/new-language"),
  project: async (_, goto) => goto("/p/hofladen"),
  failedapp: async (_, goto) => goto("/p/werkstatt"),
  fineapp: async (_, goto) => goto("/p/gipfelbuch"),
  runs: async (page, goto) => { await goto("/p/werkstatt"); await page.getByText("Every AI run").click(); await page.waitForTimeout(250); },
  settings: async (_, goto) => goto("/p/hofladen/settings"),
  connect: async (page, goto) => { await goto("/connect"); await page.locator("button.repo").first().click(); },
  account: async (_, goto) => goto("/account"),
  search: async (page, goto) => {
    await goto("/");
    const open = page.locator(".find-open");
    if (await open.isVisible()) await open.click();
    await page.getByRole("combobox").fill("Dein Warenkorb ist unbefüllt");
    await page.waitForTimeout(500);
  },
};
export default screens;
