import { expect, test } from "bun:test";
import type { LanguageState, ProjectState, Workspace } from "../server/workspace";
import { compatible, type Entry } from "../packages/client/src/protocol";
import { createCatalog } from "../src/i18n/catalog";
import { addressOf, concernAbout, joinPlural, matchSeen, needsLook, partsOf, plain, pluralForms, fieldPieces, formPieces, roleOf, splitPlural, unseen, withFormValues, withValues, type Text } from "../shared/texts";
import { localeFor, shownName } from "../src/languages";
import { plateFor } from "../src/plate";
import { extentOf, reportOf } from "../src/report";
import { sceneFor, trialAfter } from "../shared/scene";
import english from "../src/i18n/en.json";

const items = "{count, plural, =0 {No boxes} one {# box} other {# boxes}}";
const text = (key: string, source: string, more: Partial<Text> = {}): Text => ({
  key, kind: "text", source, value: null, live: false, origin: null, author: null, updatedAt: null, concern: null, checkedAt: null, checkedBy: null, rejected: null, parentValue: null, ...more,
});

test("reads a text with believable values", () => {
  expect(plain("template", "Hello {{ name }}, {{ count }} new")).toBe("Hello Anna, 3 new");
  expect([0, 1, 3].map(count => plain("icu", items, count))).toEqual(["No boxes", "1 box", "3 boxes"]);
});

test("examples follow the text's language and turn back into the original placeholders", () => {
  const source = english.versionBy;
  for (const [locale, when] of [["en", "yesterday"], ["de-AT-x-wien", "gestern"], ["fr", "hier"]] as const) {
    const shown = plain("template", source, 3, locale);
    expect(shown).toBe(`Anna, ${when}`);
    expect(matchSeen("template", source, when, locale)).toBeGreaterThan(0.8);
    expect(fieldPieces(source, source, locale).map(piece => piece.text).join("")).toBe(shown);
    expect(withValues(source, shown, source, locale, "en")).toBe(source);
    expect(plain("icu", "{name}, {when}", 3, locale)).toBe(shown);
  }
  expect(withValues("today at {{ time }}", "heute um 9:00 AM", "", "de-AT", "en")).toBe("heute um {{ time }}");
  for (const locale of ["cs", "ru", "pt-BR", "ar", "ja"]) expect(plain("template", english.formNamed, 3, locale)).not.toContain("few");
  const price = "{{ product }} now costs {{ price }}.";
  expect(withValues(price, plain("template", price, 3, "en"), "", "de-AT", "en")).toBe(price);
  expect(withValues(price, "Honig kostet € 12,50.", "", "de-AT", "en")).toBe("{{ product }} kostet {{ price }}.");
});

test("finds a text by what somebody saw", () => {
  expect(matchSeen("text", "Dein Korb ist leer", "dein korb ist leer!")).toBe(1);
  // Whatever the app filled in, not only the sample value.
  expect(matchSeen("template", "Noch {{ amount }} bis zur Bestellung", "Noch 4,90 € bis zur Bestellung")).toBeGreaterThan(0.95);
  expect(matchSeen("icu", items, "17 boxes")).toBeGreaterThan(0.7);
  expect(matchSeen("text", "Dein Korb ist leer", "Korb")).toBeGreaterThan(0.8);
  expect(matchSeen("text", "Dein Korb ist leer", "Einstellungen")).toBeLessThan(0.3);
  expect(matchSeen("text", "Der Korb ist unbefüllt", "unbefuellt")).toBeGreaterThan(0.8);
  // Every word they remember beats a shorter text with only one of them.
  expect(matchSeen("text", "Dein Korb ist leer", "Korb leer")).toBeGreaterThan(matchSeen("text", "Dein Korb", "Korb leer"));
  expect(matchSeen("text", "Costs (a.b)*", "(a.b)*")).toBeGreaterThan(0);
});

test("puts placeholders where people typed what they saw", () => {
  const source = "Add {{ amount }} more to order.";
  expect(withValues(source, "Noch 12,50 € bis zur Bestellung.")).toBe("Noch {{ amount }} bis zur Bestellung.");
  expect(withValues(source, "Noch {{ amount }} statt 12,50 €.")).toBe("Noch {{ amount }} statt 12,50 €.");
  expect(withValues("{{ count }} left", "In 30 Tagen")).toBe("In 30 Tagen");
  // As often as before: a value somebody uses twice stays two values.
  expect(withValues("{{ count }} left", "3 und 3", "{{ count }} und {{ count }}")).toBe("{{ count }} und {{ count }}");
  const forms = ["=0", "one", "other"];
  expect(forms.map(form => withFormValues(form, forms, items, ({ "=0": "Keine Kiste", one: "1 Kiste", other: "3 Kisten" } as Record<string, string>)[form]!)))
    .toEqual(["Keine Kiste", "# Kiste", "# Kisten"]);
});

test("shows and takes back every value without mixing them up", () => {
  const there = (source: string, value: string) => fieldPieces(source, value).map(piece => piece.text).join("");
  for (const [source, value, seen] of [
    ["{{ done }} of {{ count }} in {{ days }} days", "{{ days }} Tage: {{ done }} von {{ count }}", "4 Tage: 5 von 3"],
    ["Step {{ count }} of 3", "3 Schritte, das ist {{ count }}", "3 Schritte, das ist 4"],
    ["{{ price }} at {{ time }}", "Um {{ time }}: {{ price }}", "Um 9:00: 12,50 €"],
    ["Hi {{ name }}", "Servus {{ nmae }}", "Servus {{ nmae }}"],
  ] as const) {
    expect(there(source, value)).toBe(seen);
    expect(withValues(source, seen, value)).toBe(value);
  }
  const forms = ["one", "few", "many", "other"], source = "{n, plural, one {# box for {name}} other {# boxes for {name}}}";
  expect(forms.map(form => formPieces(form, forms, source, "# {name}").map(piece => piece.text).join(""))).toEqual(["1 Anna", "3 Anna", "5 Anna", "1,5 Anna"]);
  expect(withFormValues("few", forms, source, "3 pudełka dla Anna")).toBe("# pudełka dla {name}");
});

test("takes simple plurals apart and leaves the rest alone", () => {
  expect(splitPlural(items)).toEqual({ arg: "count", forms: { "=0": "No boxes", one: "# box", other: "# boxes" } });
  expect(splitPlural(`You have ${items}`)).toBeNull();
  expect(splitPlural("{")).toBeNull();
  expect(pluralForms(items, "de-AT-x-wien")).toEqual(["=0", "one", "other"]);
  expect(pluralForms("{n, plural, one {#} other {#}}", "pl")).toEqual(["one", "few", "many", "other"]);
});

test("says what looks odd about a translation", () => {
  const voice = { locale: "de-AT", instructions: "Say \"du\"", glossary: { box: "Kiste" } };
  const why = (key: string, source: string, value: string) => concernAbout(key, { kind: "text", source } as Entry, value, voice)?.code;
  expect(why("a.apply", "Use voucher", "Verwenden Sie den Code")).toBe("formal");
  expect(why("a.title", "They are here", "Sie sind da")).toBeUndefined();
  expect(why("a.title", "You have not watched anything together yet.", "Ihr habt noch nichts zusammen geschaut.")).toBeUndefined();
  expect(why("a.title", "Your basket", "Ihr Korb")).toBe("formal");
  const formal = (instructions: string, value: string) => concernAbout("a.body", { kind: "text", source: "Your basket" } as Entry, value, { locale: "de-AT", instructions })?.code;
  expect(formal("Say \"Sie\", never \"du\".", "Ihr Korb")).toBeUndefined();
  expect(formal("Say \"Sie\", never \"du\".", "Dei Kurb")).toBe("informal");
  expect(formal("Say \"du\", never \"Sie\".", "Ihr Korb")).toBe("formal");
  expect(["Sag „Sie“, nicht „du“.", "Sag „du“. Kurz und herzlich.", "Per Sie, wie im Amt.", "Never \"Sie\".", "Never du", "Informal, short.", "Short and warm. Sie soll freundlich klingen."].map(addressOf)).toEqual(["Sie", "du", "Sie", "du", "Sie", "du", undefined]);
  expect(why("a.body", "Your box is packed", "Dein Paket ist gepackt")).toBe("glossary");
  expect(why("a.body", "Your boxes", "Deine Kisten")).toBeUndefined();
  const glossary = (term: string, target: string, value: string) => concernAbout("a.body", { kind: "text", source: `The ${term} here` } as Entry, value, { ...voice, glossary: { [term]: target } })?.code;
  expect([glossary("basket", "Korb", "Die Körbe hier"), glossary("order", "bestellen", "Hier bestellt")]).toEqual([undefined, undefined]);
  expect(glossary("potatoes", "Erdäpfl", "Die Erdäpfel hier")).toBe("glossary");
  expect(why("a.body", "Try again later", "Try again later")).toBe("english");
  for (const source of [english.versionBy, english.formNamed]) {
    expect(concernAbout("label", { kind: "template", source }, source, voice)).toBeNull();
  }
  expect(why("farm.open", "Open", "Öffnen")).toBe("ambiguous");
  expect(why("a.save", "Save it", "Jetzt alles sofort und dauerhaft speichern")).toBe("long");
  expect(why("a.title", "Your basket", "Dein Korb")).toBeUndefined();
});

test("knows which texts nobody has read", () => {
  const ai = text("a", "A", { value: "Ä", origin: "ai" });
  expect([unseen(ai), needsLook(ai)]).toEqual([true, false]);
  expect(unseen({ ...ai, checkedAt: "2026-01-01" })).toBe(false);
  expect(unseen({ ...ai, origin: "human" })).toBe(false);
  expect(needsLook(text("a", "A", { rejected: "Ä" }))).toBe(true);
});

test("groups texts into parts of the app and guesses their role", () => {
  const parts = partsOf(["checkout.title", "accountUrl", "accountKey", "accountSave", "lonely"]);
  expect([...parts.values()]).toEqual(["checkout", "account", "account", "account", ""]);
  expect(roleOf("checkout.voucher.apply", "Apply")).toBe("action");
  expect(roleOf("signin.email.label", "E-mail")).toBe("label");
  const texts = [text("a.dialog.title", "Sure?"), text("a.dialog.body", "It is gone then."), text("a.dialog.confirm", "Yes"), text("b.x", "X")];
  const scene = sceneFor(texts, texts[2]!);
  expect([scene.kind, scene.items.map(item => item.role)]).toEqual(["dialog", ["title", "body", "action"]]);
  expect(sceneFor(texts, texts[3]!).kind).toBe("alone");
  // Alone in its place, but not in its part of the app.
  const farm = [text("farm.hours.open", "Open"), text("farm.map", "Map"), text("farm.name", "Farm")];
  expect(sceneFor(farm, farm[0]!).items.length).toBe(3);
});

test("tries a voice on whole screens, each text once and no more than asked for", () => {
  const texts = ["order.cancel.title", "order.cancel.body", "order.cancel.confirm", "order.cancel.keep", "signin.email.label", "signin.email.placeholder", "farm.a", "farm.b", "farm.c", "farm.d", "farm.e", "farm.f", "farm.g", "nav.home", "nav.shop"]
    .map(key => ({ key, kind: "text" as const, source: "Some words" }));
  const keys = texts.map(text => text.key);
  const trial = (skip: number, focus?: string) => trialAfter(texts, keys, left => [...left].reverse().slice(0, 12), { limit: 12, skip, focus });
  const said = (screens: ReturnType<typeof trial>) => screens.flatMap(screen => screen.items.map(item => item.text.key));
  const first = trial(0);
  expect(first[0]!.kind).toBe("form");
  expect(new Set(first.map(screen => screen.kind)).size).toBe(first.length);
  expect([said(first).length <= 12, new Set(said(first)).size]).toEqual([true, said(first).length]);
  // The text somebody asks for comes first, also in the middle of a long list.
  const asked = trial(0, "farm.g");
  expect([asked[0]!.focus, asked[0]!.items.some(item => item.text.key === "farm.g"), said(asked).length <= 12]).toEqual(["farm.g", true, true]);

  // Other texts are other texts, until all had their turn.
  expect(said(trial(1)).filter(key => !said(first).includes(key)).length).toBeGreaterThan(0);
  expect(new Set([...said(first), ...said(trial(1))])).toEqual(new Set(keys));
  expect(trial(2)).toEqual(first);
  expect(trialAfter([], [], left => left, { limit: 12, skip: 3 })).toEqual([]);
});

test("gives languages and dialects a tag", () => {
  expect(localeFor("French", "")).toBe("fr");
  expect(["Russian", "Vietnamese", "Russisch", "русский", "Brazilian Portuguese", "Swiss German", "pt-br", "ru", "gsw", "bar", "haw-US"].map(name => localeFor(name, "de-AT"))).toEqual(["ru", "vi", "ru", "ru", "pt-BR", "gsw", "pt-BR", "ru", "gsw", "bar", "haw-US"]);
  expect(localeFor("Styrian", "de-AT")).toBe("de-AT-x-styrian");
  expect(localeFor("Grüß Gott Deutsch", "de-AT-x-wien")).toBe("de-AT-x-gruss-gott-deutsch");
  expect(localeFor("  ", "de-AT")).toBe("");
});

test("names a language that was never set up", () => {
  expect([["de-AT", "de-AT"], ["de", "Hochdeutsch"], ["de-AT-x-wien", "de-AT-x-wien"], ["de-AT-x-mundart", "Mundart"], ["de-AT-x-gsiberg", "de-AT-x-gsiberg"]].map(([locale, stored]) => shownName(locale!, stored!)))
    .toEqual(["Austrian German", "Hochdeutsch", "Viennese", "Mundart", "de-AT-x-gsiberg"]);
});

test("gives an icon a plate only where it could not be seen", () => {
  const icon = (...parts: [count: number, ...rgba: number[]][]) => parts.flatMap(([count, ...rgba]) => Array.from({ length: count }, () => rgba).flat());
  const clear = [0, 0, 0, 0], black = [10, 10, 10, 255], white = [255, 255, 255, 255], red = [196, 18, 47, 255], orange = [250, 160, 50, 255];
  expect(plateFor(icon([40, ...clear], [60, ...black]))).toBe("light");
  expect(plateFor(icon([40, ...clear], [40, ...orange], [20, ...black]))).toBe("light");
  expect(plateFor(icon([40, ...clear], [60, ...white]))).toBe("dark");
  expect(plateFor(icon([40, ...clear], [50, ...red], [10, ...white]))).toBe("");
  expect(plateFor(icon([3, ...clear], [97, ...black]))).toBe("");
});

test("reports each cause once, the worst first, and brings back what has grown", () => {
  const language = (locale: string, more: Partial<LanguageState> = {}): LanguageState => ({
    locale, name: locale, parentLocale: "", voice: "", missing: 0, rejected: 0, unseen: 0, odd: 0, examples: [], byAi: 0, byPeople: 0, oldVoice: 0, lastWrittenAt: null, run: null, queued: false, problem: null, ...more,
  });
  const project = (name: string, languages: LanguageState[], more: Partial<ProjectState> = {}): ProjectState => ({
    project: name, provider: "gitea", host: "", owner: "", repo: "", branch: "main", icon: null, texts: 10, sourceLocale: "en", fetchedAt: null, fetching: false,
    schedule: { on: false, minutes: 1440, translates: false }, problem: null, languages, removed: [], ...more,
  });
  const down = { code: "ai_down" as const, message: "", at: null, jobId: "1" };
  const workspace: Workspace = {
    lately: [], setAside: {}, disconnected: [], projects: [
      project("empty", [], { texts: null }),
      project("a", [language("de", { missing: 4, problem: down }), language("fr", { missing: 5 }), language("it", { missing: 3, run: { id: "r", done: 1, total: 3, startedAt: "" } })]),
      project("b", [language("de", { missing: 2, rejected: 2, odd: 3, unseen: 7 }), language("es", { missing: 1, problem: down })]),
    ],
  };
  const report = reportOf(workspace);
  expect(report.needsYou.map(item => [item.kind, item.amount])).toEqual([["ai", 5], ["look", 5], ["missing", 5], ["empty", 1]]);
  expect(report.running.map(place => place.language.locale)).toEqual(["it"]);
  expect(report.unread.length).toBe(1);
  const aside = (amount: number) => reportOf({ ...workspace, setAside: { "missing:a:fr": amount } }).setAside.length;
  expect([aside(5), aside(4)]).toEqual([1, 0]);
  expect(reportOf(workspace, "b").needsYou.map(item => item.kind)).toEqual(["ai", "look"]);

  // However many languages one failure hit, it can be put off, stays off while some get done, and comes back when more fails.
  const broken = (jobs: number[]): Workspace => ({ ...workspace, projects: [project("d", jobs.map(job => language(`l${job}`, { missing: 1, problem: { ...down, at: `2026-01-${10 + job}`, jobId: `${job}`.padStart(36, "0") } })))] });
  const [cause] = reportOf(broken([1, 2, 3, 4, 5, 6, 7, 8, 9])).needsYou, putOff = { [cause!.id]: extentOf(cause!) };
  expect(cause!.id.length).toBeLessThan(300);
  expect([[2, 9], [1, 2], [2, 9, 10], [10]].map(jobs => reportOf({ ...broken(jobs), setAside: putOff }).needsYou.length)).toEqual([0, 0, 1, 1]);

  // Many languages of one app are one thing to hear about, also while they get done after it was put off.
  const wide = (locales: string[], setAside = {}): Workspace => ({ ...workspace, setAside, projects: [project("c", locales.map(locale => language(locale, { missing: 2 })))] });
  const four = ["cs", "da", "fi", "it"];
  expect(reportOf(wide(four)).needsYou.map(item => [item.kind, item.id, item.amount])).toEqual([["gaps", "missing:c", 8]]);
  expect(reportOf(wide(four.slice(1))).needsYou.map(item => item.kind)).toEqual(["missing", "missing", "missing"]);
  expect(reportOf(wide(four.slice(3), { "missing:c": 8 })).setAside.map(item => [item.kind, item.amount])).toEqual([["gaps", 2]]);
  expect(reportOf(wide([...four, "sv"], { "missing:c": 8 })).needsYou.map(item => item.amount)).toEqual([10]);
  expect(reportOf(wide([...four, "sv"], { "missing:c:cs": 2 })).needsYou.map(item => item.amount)).toEqual([8]);
});

test("the German of this UI fits the English", async () => {
  const german: Record<string, string> = await Bun.file("scripts/schmaeh-de-AT.json").json();
  const { entries } = createCatalog(english);
  expect(Object.keys(german)).toEqual(Object.keys(entries));
  expect(Object.keys(entries).filter(key => !german[key] || !compatible(entries[key]!, german[key]!))).toEqual([]);
});

test("a value keeps its sample, also next to the same word", () => {
  const sample = plain("template", "{{ product }} kostet jetzt mehr.").split(" ")[0]!;
  expect(sample).not.toBe("product");
  expect(plain("template", `{{ product }} kostet jetzt mehr. ${sample} ist super.`)).toBe(`${sample} kostet jetzt mehr. ${sample} ist super.`);
});

test("en.json has every text the UI uses and no other", async () => {
  let code = "";
  for (const file of new Bun.Glob("**/*.{ts,tsx}").scanSync("src")) code += await Bun.file(`src/${file}`).text();
  const words = new Set([...code.matchAll(/["'`](\w+)["'`]/g)].map(match => match[1]!));
  const unused = Object.keys(english).filter(key => !words.has(key) && !words.has(key.replace(/(One|Other)$/, "")));
  expect(unused).toEqual([]);
  // `tn` puts the ending on, so TypeScript cannot check these.
  const counted = [...code.matchAll(/\btn\((?:[^()"]*\? )?"(\w+)"(?: : "(\w+)")?/g)].flatMap(match => [match[1], match[2]]).filter(Boolean);
  expect(counted.length).toBeGreaterThan(20);
  expect(counted.filter(key => !(`${key}One` in english) || !(`${key}Other` in english))).toEqual([]);
});
