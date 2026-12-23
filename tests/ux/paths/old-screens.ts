import type { Screens } from "../shots";

const open = async (page: any, goto: (path: string) => Promise<void>, project: string, tab?: string) => {
  await goto("/");
  await page.locator(".project-trigger").click();
  await page.locator(".project-option", { hasText: project }).first().click();
  await page.waitForTimeout(250);
  if (tab) await page.locator(".header-tab", { hasText: tab }).click();
  await page.waitForTimeout(250);
};

const screens: Screens = {
  start: async (_, goto) => goto("/"),
  overview: (page, goto) => open(page, goto, "hofladen"),
  translations: (page, goto) => open(page, goto, "hofladen", "Translations"),
  agents: (page, goto) => open(page, goto, "werkstatt", "Agents"),
  settings: (page, goto) => open(page, goto, "hofladen", "Settings"),
};
export default screens;
