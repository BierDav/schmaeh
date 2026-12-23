/** What each task starts from and when it is done. How to do it in a given UI is in paths/. */
import type { SQL } from "bun";
import type { User } from "./browser";
import { imitate, type Control } from "./fakes";
import { viennese } from "./seed";
import type { App } from "./stack";

export type World = {
  user: User;
  app: App;
  db: SQL;
  control: Control;
  /** Opens a second tab with the same login. */
  newTab: (url: string) => Promise<any>;
  /** What the app of [project] shows for [key] right now, from the delivery API. */
  live: (project: string, locale: string, key: string) => Promise<string | undefined>;
};

export const styrian = {
  name: "Styrian",
  instructions: "Styrian as in Graz, not as in a comedy. Say \"du\".",
  glossary: { basket: "Körberl", potatoes: "Erdäpfel" },
};
export const wrong = { seen: "Dein Warenkorb ist unbefüllt", right: "Dein Korb ist leer", key: "basket.empty.title" };
export const corrections = [
  { key: "checkout.voucher.apply", ai: "Verwenden Sie den Gutschein-Code", right: "Einlösen" },
  { key: "farm.open", ai: "Öffnen", right: "Geöffnet" },
];
export const place = { project: "hofladen", locale: "de-AT", key: "orders.cancel.title", english: "Cancel this order?", german: "Bestellung stornieren?" };

/** The Viennese a person would type for an English text. */
export const byHand = (english: string) => imitate(english, "de-AT-x-wien", viennese, {}, false);

/** One UI's way through the tasks. A path throws [Impossible] when the UI has no way to do it. */
export type Paths = {
  screenOf: (page: any) => Promise<string>;
  /** Whether the UI shows projects before it has loaded them, or claims there are none. */
  tasks: Record<number, (world: World) => Promise<void>>;
};

export type Task = {
  title: string;
  fresh?: true;
  before?: (world: World) => Promise<void>;
  done: (world: World) => Promise<void>;
};

function expect(ok: boolean, what: string) {
  if (!ok) throw new Error(`Not done: ${what}`);
}

async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  expect(false, what);
}

const missing = async (world: World, project: string, locale: string) => {
  const overview = await world.app.api(`/api/projects/${project}/overview`);
  return overview.locales.find((item: { locale: string }) => item.locale === locale)?.missing as number | undefined;
};

export const tasks: Record<number, Task> = {
  1: {
    title: "New user connects a repository and gets German",
    fresh: true,
    done: async world => {
      await until(async () => (await missing(world, "kellerkino", "de-AT").catch(() => undefined)) === 0, "kellerkino is translated into German");
    },
  },
  2: { title: "See which projects and languages need attention", done: async () => {} },
  3: {
    title: "Fix a wrong German text found by its sentence",
    done: async world => expect(await world.live("hofladen", "de-AT", wrong.key) === wrong.right, "the corrected text is live"),
  },
  4: {
    title: "Translate ten texts by keyboard",
    done: async world => {
      expect(await missing(world, "hofladen", "de-AT-x-wien") === 290, "exactly ten more texts are translated");
    },
  },
  5: {
    title: "Check what AI wrote since yesterday, correct two",
    done: async world => {
      for (const { key, right } of corrections) expect(await world.live("hofladen", "de-AT", key) === right, `${key} is corrected`);
    },
  },
  6: {
    title: "Add a dialect with tone and glossary",
    done: async world => {
      const rows = await world.db`SELECT locale, name, parent_locale, instructions, glossary FROM project_locales WHERE project = 'hofladen' AND name = ${styrian.name}`;
      expect(rows.length === 1 && rows[0].parent_locale === "de-AT" && rows[0].instructions === styrian.instructions &&
        JSON.stringify(Object.entries(rows[0].glossary).sort()) === JSON.stringify(Object.entries(styrian.glossary).sort()), "Styrian is set up as asked");
    },
  },
  7: {
    title: "Find out why an agent failed and retry",
    done: async world => {
      await until(async () => (await missing(world, "werkstatt", "de-AT")) === 0, "Werkstatt has nothing missing");
    },
  },
  8: {
    title: "Switch project while translating",
    done: async world => {
      expect(await missing(world, "werkstatt", "de-AT") === 39, "one Werkstatt text is translated");
      expect(await missing(world, "hofladen", "de-AT-x-wien") === 299, "the Hofladen text is finished");
    },
  },
  9: { title: "Reload, Back and a copied link keep the place", done: async () => {} },
  10: {
    title: "Recover a half-typed text and a removed language",
    done: async world => {
      const [row] = await world.db`SELECT name, parent_locale, instructions FROM project_locales WHERE project = 'gipfelbuch' AND locale = 'de-AT-x-tirol'`;
      expect(row?.name === "Tyrolean" && row.parent_locale === "de-AT" && row.instructions.startsWith("Tyrolean, but"), "Tyrolean is back as it was");
      expect(await missing(world, "gipfelbuch", "de-AT-x-tirol") === 0, "with all its texts");
    },
  },
};
