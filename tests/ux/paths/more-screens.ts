/** States between the main screens: running, failed, empty, finished, open menus. */
import type { Screens } from "../shots";

const phone = (page: any) => page.locator(".top .only-phone").first().isVisible();
const screens: Screens = {
  signin: async (page, goto) => { await page.context().clearCookies(); await goto("/p/hofladen/de-AT"); },
  menu: async (page, goto) => { await goto("/p/hofladen"); if (await phone(page)) await page.locator(".top > button").first().click(); else await page.locator(".profile > summary").click(); },
  doubt: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look&text=checkout.voucher.apply"); await page.waitForTimeout(700); },
  decide: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look&text=farm.open"); await page.waitForTimeout(700); },
  write: async (_, goto) => goto("/p/hofladen/de-AT-x-wien/round?of=missing&text=catalogue.apples.alert"),
  inlist: async (_, goto) => goto("/p/hofladen/de-AT?text=farm.open"),
  roundend: async (page, goto) => { await goto("/p/hofladen/de-AT/round?of=look"); for (let i = 0; i < 11; i++) { await page.getByRole("button", { name: "Skip" }).click(); await page.waitForTimeout(40); } },
  disconnected: async (page, goto) => { await goto("/p/gipfelbuch/settings"); await page.getByRole("button", { name: "Disconnect" }).click(); await page.locator("dialog").getByRole("button", { name: "Disconnect" }).click(); await page.waitForTimeout(700); await goto("/p/gipfelbuch"); },
  remove: async (page, goto) => { await goto("/p/hofladen/de-AT-x-wien"); await page.locator(".place .menu > summary").click(); await page.getByRole("button", { name: "Remove this language" }).click(); },
  empty: async (_, goto) => goto("/p/stammtisch"),
  finished: async (_, goto) => goto("/p/gipfelbuch"),
  nopage: async (_, goto) => goto("/p/nirgends"),
  broken: async (page, goto) => { await goto("/p/hofladen/de-AT?text=basket.changed.body"); await page.locator(".desk textarea").first().fill("Preis geändert"); },
  replaced: async (page, goto) => { await goto("/p/hofladen/de-AT?show=look"); await page.locator(".row", { hasText: "Dunkel" }).click(); },
  todaybottom: async (page, goto) => { await goto("/"); await page.evaluate(() => scrollTo(0, 99999)); },
  account: async (page, goto) => { await goto("/account"); await page.evaluate(() => scrollTo(0, 99999)); },
  nothing: async (page, goto) => { await goto("/"); if (await phone(page)) await page.locator(".find-open").click(); await page.getByRole("combobox").fill("viennese"); await page.waitForTimeout(400); },
  loading: async (page, goto) => { await page.route("**/api/workspace", () => {}); await page.goto((await page.evaluate(() => location.href)) === "about:blank" ? "about:blank" : "/").catch(() => {}); await goto("/").catch(() => {}); },
  failed: async (page, goto) => { await page.route("**/api/workspace", (route: any) => route.fulfill({ status: 503, json: { error: "PostgreSQL unavailable" } })); await goto("/"); },
};
export default screens;
