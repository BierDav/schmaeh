import type { Screens } from "../shots";

const screens: Screens = {
  today: async (_, goto) => goto("/"),
  texts: async (_, goto) => goto("/p/hofladen/de-AT"),
  text: async (_, goto) => goto("/p/hofladen/de-AT?text=basket.items"),
  viennese: async (_, goto) => goto("/p/hofladen/de-AT-x-wien?show=missing"),
  round: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look"); await page.waitForTimeout(400); },
  voice: async (page, goto) => { await goto("/p/hofladen/de-AT-x-wien/voice"); await page.locator(".voice-form").getByLabel("How it sounds").fill("Thick, strong Viennese. Say “du”."); await page.getByRole("button", { name: /Show me|Try this voice/ }).click(); await page.waitForTimeout(600); },
  voicenow: async (_, goto) => goto("/p/hofladen/de-AT-x-wien/voice"),
  newlanguage: async (page, goto) => { await goto("/p/hofladen/new-language"); await page.waitForTimeout(500); },
  styrian: async (page, goto) => { await goto("/p/hofladen/new-language"); await page.locator(".voice-form").getByLabel("Language or dialect").fill("Styrian"); await page.locator(".voice-form").getByLabel("How it sounds").fill("Styrian, warm and short. Say “du”."); await page.getByRole("button", { name: /Show me|Try this voice/ }).click(); await page.waitForTimeout(600); },
  project: async (_, goto) => goto("/p/hofladen"),
  failedapp: async (_, goto) => goto("/p/werkstatt"),
  fineapp: async (_, goto) => goto("/p/gipfelbuch"),
  apps: async (page, goto) => { await goto("/p/gipfelbuch"); if (await page.locator(".top .only-phone").first().isVisible()) await page.locator(".top .only-phone").first().click(); await page.getByRole("button", { name: "All apps" }).click(); },
  menu: async (page, goto) => { await goto("/p/gipfelbuch/pl"); if (await page.locator(".top .only-phone").first().isVisible()) await page.locator(".top .only-phone").first().click(); await page.waitForTimeout(300); },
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
