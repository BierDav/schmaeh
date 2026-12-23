import type { Screens } from "../shots";

const screens: Screens = {
  today: async (_, goto) => goto("/"),
  texts: async (_, goto) => goto("/p/hofladen/de-AT"),
  text: async (_, goto) => goto("/p/hofladen/de-AT?text=basket.items"),
  viennese: async (_, goto) => goto("/p/hofladen/de-AT-x-wien?show=missing"),
  round: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look"); await page.waitForTimeout(400); },
  voice: async (page, goto) => { await goto("/p/hofladen/de-AT-x-wien/voice"); await page.locator(".voice-form").getByLabel("How it sounds").fill("Thick, strong Viennese. Say “du”."); await page.getByRole("button", { name: /Show me|Try this voice/ }).click(); await page.waitForTimeout(600); },
  voicenow: async (_, goto) => goto("/p/hofladen/de-AT-x-wien/voice"),
  presets: async (page, goto) => { await goto("/p/hofladen/new-language"); await page.waitForTimeout(300); },
  preset: async (page, goto) => { await goto("/p/hofladen/new-language?look=arabic"); await page.waitForTimeout(300); },
  presetnone: async (page, goto) => { await goto("/p/hofladen/new-language?q=klingon"); await page.waitForTimeout(300); },
  trypreset: async (page, goto) => { await goto("/p/hofladen/new-language?use=styrian"); await page.waitForTimeout(700); },
  tryodd: async (page, goto) => {
    await goto("/p/hofladen/new-language?use=styrian");
    for (const [i, word] of ["Saturday", "Sonnabend"].entries()) await page.locator(".term input").nth(i).fill(word);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForTimeout(500);
    await page.locator(".trial-odd").click({ timeout: 800 }).catch(() => {});
    await page.getByRole("button", { name: "Narrow screen" }).click();
  },
  tryarabic: async (page, goto) => { await goto("/p/hofladen/new-language?use=arabic"); await page.getByRole("button", { name: "Next screen" }).click(); await page.waitForTimeout(300); },
  tryfind: async (page, goto) => { await goto("/p/hofladen/new-language?use=styrian"); await page.getByRole("button", { name: "Find a text" }).click(); await page.getByLabel("Search by wording or key").fill("basket"); await page.waitForTimeout(200); },
  makepreset: async (page, goto) => {
    await goto("/p/hofladen/new-language?make=viennese");
    const dialog = page.locator("dialog[open]");
    await dialog.getByLabel("Name", { exact: true }).fill("Grandma’s Viennese");
    await dialog.getByRole("button", { name: "Warm" }).click();
    await dialog.getByRole("button", { name: "Show examples" }).click();
    await page.waitForTimeout(500);
  },
  general: async (_, goto) => goto("/settings"),
  project: async (_, goto) => goto("/p/hofladen"),
  failedapp: async (_, goto) => goto("/p/werkstatt"),
  fineapp: async (_, goto) => goto("/p/gipfelbuch"),
  apps: async (_, goto) => goto("/apps"),
  menu: async (page, goto) => { await goto("/p/gipfelbuch/pl"); if (await page.locator(".top").isVisible()) await page.locator(".top > button").first().click(); await page.waitForTimeout(300); },
  runs: async (page, goto) => { await goto("/p/werkstatt"); await page.getByText("Every AI run").click(); await page.waitForTimeout(250); },
  settings: async (_, goto) => goto("/p/hofladen/settings"),
  connect: async (page, goto) => { await goto("/connect"); await page.locator("button.repo").first().click(); },
  account: async (_, goto) => goto("/account"),
  search: async (page, goto) => { await goto("/"); await page.keyboard.press("ControlOrMeta+k"); await page.getByRole("combobox").fill("Dein Warenkorb ist unbefüllt"); await page.waitForTimeout(500); },
  palette: async (page, goto) => { await goto("/p/hofladen/de-AT"); await goto("/p/werkstatt"); await goto("/p/gipfelbuch"); await page.keyboard.press("ControlOrMeta+k"); await page.waitForTimeout(200); },
  german: async (page, goto) => { await goto("/p/hofladen"); await page.keyboard.press("ControlOrMeta+k"); await page.getByRole("combobox").fill("german"); await page.waitForTimeout(500); },
  switch: async (page, goto) => { await goto("/apps"); if (await page.locator(".top").isVisible()) await page.locator(".top > button").first().click(); await page.waitForTimeout(250); await page.locator(".rail-level:not([hidden]) .rail-label button").click(); await page.waitForTimeout(200); },
  icon: async (page, goto) => { await goto("/p/hofladen/settings"); await page.getByRole("button", { name: "Choose an image" }).click(); await page.waitForTimeout(600); },
};
export default screens;
