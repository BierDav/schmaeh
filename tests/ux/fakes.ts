/**
 * Stand-ins for everything Schmäh talks to, on one loopback port: the sign-in provider (which also
 * hands out Git tokens, as Logto does), a Gitea and a GitHub host, an OpenAI-compatible AI, and an S3 bucket.
 *
 * `POST /control` changes how they behave while they run, see [Control].
 */
import { randomBytes } from "node:crypto";
import type { Catalog, Entry } from "../../packages/client/src/protocol";
import { placeholders } from "../../packages/client/src/protocol";
import { sampleTexts } from "../../shared/presets";
import { iconOf, manyApps, otherPictures } from "./sample/icons";
import { gipfelbuch, hofladen, kellerkino, parse, werkstatt, type SampleText } from "./sample/texts";

export type Control = {
  /** Milliseconds per AI request, plus a little for every text in it. */
  aiDelay: number;
  /** HTTP status the AI answers with; 0 for normal answers. */
  aiStatus: number;
  /** Whether the AI makes the mistakes in the sample texts. */
  aiSlips: boolean;
  /** How many texts the AI leaves out of each answer. */
  aiLosses: number;
  /** How many of the next answers cannot be read. Counts down. */
  aiGarbled: number;
  gitDown: boolean;
  /** The Git login has expired. */
  gitLoginExpired: boolean;
  /** Which state of the farm shop's repository is current. */
  revision: 1 | 2 | 3;
};

export const bucketName = "schmaeh-pictures";
export type Person = { username: string; name: string; email: string };
export const people: Record<string, Person> = {
  resi: { username: "resi", name: "Resi Wallner", email: "resi@hofladen.example" },
  leo: { username: "leo", name: "Leo Brandl", email: "leo@kellerkino.example" },
};

/** Texts that joined the farm shop with its second release. */
export const isNewInRevision2 = (key: string) =>
  /^(basket|push|mail|help|farm)\./.test(key) || /^checkout\.(voucher|done)\./.test(key) || /^signin\./.test(key);

/** English that read differently in the first release, with the German a person wrote for it. */
export const firstRelease: Record<string, { en: string; de: string }> = {
  "product.storage.cellar": { en: "Keep somewhere dark.", de: "Im Finstern lagern, am besten im Erdäpfelkeller." },
  "orders.cancel.body": { en: "You get your money back.", de: "Dein Geld kriegst du natürlich zurück." },
};

const thirdRelease = parse(`
  gift.title = Give a box as a gift || Verschenk eine Kiste
  gift.body = We write a card and tie a ribbon around it. || Wir schreiben ein Kärtchen und binden eine Schleife drum.
  gift.recipient = Who gets it? || Wer kriegt sie?
  gift.action = Choose a box || Kiste aussuchen
  gift.sent.title = {{ name }} will be happy || {{ name }} wird sich freuen
`);

export function farmShop(revision: Control["revision"]): SampleText[] {
  if (revision === 1) {
    return hofladen.filter(text => !isNewInRevision2(text.key))
      .map(text => (firstRelease[text.key] ? { ...text, ...firstRelease[text.key] } : text));
  }
  return revision === 2 ? hofladen : [...hofladen, ...thirdRelease];
}

export function entry(text: SampleText): Entry {
  if (text.arg) return { kind: "icu", source: text.en, args: [{ name: text.arg, type: "number" }] };
  return { kind: placeholders(text.en).length ? "template" : "text", source: text.en };
}

export function catalogOf(texts: SampleText[]): Catalog {
  return { v: 1, sourceLocale: "en", entries: Object.fromEntries(texts.map(text => [text.key, entry(text)])) };
}

const stammtisch = parse(`
  table.title = Tonight at {{ place }} || Heute im {{ place }}
  table.seats #count = {count, plural, one {# seat left} other {# seats left}} || {count, plural, one {Noch # Platz} other {Noch # Plätze}}
  table.join = Come along || Ich komm auch
  table.late = I will be late || Ich komm später
  round.title = Whose round is it? || Wer zahlt die Runde?
  round.paid = {{ name }} paid || {{ name }} hat gezahlt
`);

type Repo = { owner: string; name: string; description: string; private?: boolean; texts?: (control: Control) => SampleText[] };
const repos: Repo[] = [
  { owner: "hofladen", name: "hofladen", description: "Order from farmers nearby, collect on Saturday", private: true, texts: c => farmShop(c.revision) },
  { owner: "resi", name: "gipfelbuch", description: "A log book for hikers", texts: () => gipfelbuch },
  { owner: "resi", name: "werkstatt", description: "Repairs and appointments for the bike shop", private: true, texts: () => werkstatt },
  { owner: "resi", name: "stammtisch", description: "Who comes to the pub tonight", texts: () => stammtisch },
  { owner: "leo", name: "kellerkino", description: "Film nights at home", texts: () => kellerkino },
  { owner: "leo", name: "dotfiles", description: "Shell and editor settings" },
  { owner: "leo", name: "plattenspieler-firmware", description: "Turntable speed control", private: true },
];

/** Only listed by name: the many apps come from seed-many.ts, and nobody connects them. */
const unlisted: Repo[] = manyApps.map(name => ({ owner: "resi", name, description: "" }));

/** The files of a repository besides its texts, by the hash Git would give them. */
function filesOf(repo: Repo): { path: string; sha: string; content: string }[] {
  const icon = iconOf(repo.name), files: Record<string, string> = icon ? { "public/icon.svg": icon, ...(repo.name === "hofladen" ? otherPictures(repo.name) : {}) } : {};
  return Object.entries(files).map(([path, content]) => ({ path, content, sha: new Bun.CryptoHasher("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex") }));
}

/** What the examples of a preset are written from. */
const examples = sampleTexts.map((en, i): SampleText => ({ key: `example.${i}`, en, de: ["Willkommen zurück, Anna!", "Dein Korb ist noch leer. Schau dich um!", "Änderungen speichern", "Das hat nicht geklappt. Bitte probier es noch einmal."][i]! }));

const everything = new Map<string, SampleText>(examples.map(text => [text.en, text]));
for (const text of [...stammtisch, ...kellerkino, ...werkstatt, ...gipfelbuch, ...farmShop(3)]) everything.set(text.en, text);

const soft: [RegExp, string][] = [[/\bnicht\b/g, "ned"], [/\bNicht\b/g, "Ned"], [/\bnichts\b/g, "nix"], [/\bNichts\b/g, "Nix"], [/\bist\b/g, "is"]];
const broad: [RegExp, string][] = [
  ...soft,
  [/\beinen\b/g, "an"], [/\beine\b/g, "a"], [/\bein\b/g, "a"], [/\bEin\b/g, "A"], [/\bEine\b/g, "A"],
  [/\bdas\b/g, "des"], [/\bDas\b/g, "Des"], [/\bich\b/g, "i"], [/\bIch\b/g, "I"], [/\bwir\b/g, "ma"], [/\bWir\b/g, "Mia"],
  [/\bheute\b/g, "heit"], [/\bHeute\b/g, "Heit"], [/\bnoch\b/g, "no"], [/\bNoch\b/g, "No"], [/\bNochmal\b/g, "No amoi"], [/\bnochmal\b/g, "no amoi"],
  [/\bschon\b/g, "scho"], [/\bwieder\b/g, "wieda"], [/\bwas\b/g, "wos"], [/\bWas\b/g, "Wos"], [/\bhat\b/g, "hot"], [/\bhaben\b/g, "ham"],
  [/\bdein\b/g, "dei"], [/\bDein\b/g, "Dei"], [/\bKorb\b/g, "Kurb"], [/\bKiste\b/g, "Kistl"], [/\bKisten\b/g, "Kistln"], [/\bauf\b/g, "auf"],
];
const thick: [RegExp, string][] = [
  ...broad,
  [/\bschau\b/g, "schau amoi"], [/\bgeht\b/g, "geht eh"], [/\bDanke\b/g, "Dank da schee"], [/\bPasst\b/g, "Passt, Oida"], [/\bweg\b/g, "furt"],
  [/\bklein(e|er|es|en)?\b/g, "klan"], [/\bgut\b/g, "guat"], [/\bzurück\b/g, "z'ruck"], [/\bmorgen\b/g, "morg'n"], [/\bSamstag\b/g, "Samsdog"],
  [/\bFreitag\b/g, "Freidog"], [/\bimmer\b/g, "imma"], [/\bnur\b/g, "nua"], [/\bmehr\b/g, "mea"], [/\bvon\b/g, "vo"], [/\bwartet\b/g, "woat"], [/\bleer\b/g, "laar"],
  [/\bdeine\b/g, "dei"], [/\bDeine\b/g, "Dei"], [/\bgepackt\b/g, "packt"], [/\bsobald\b/g, "waun"], [/\bauch\b/g, "a"], [/\bsind\b/g, "san"],
];

const formal: [RegExp, string][] = [[/\bdu\b/g, "Sie"], [/\bDu\b/g, "Sie"], [/\bdeine\b/g, "Ihre"], [/\bDeine\b/g, "Ihre"], [/\bdein\b/g, "Ihr"], [/\bDein\b/g, "Ihr"], [/\bdir\b/g, "Ihnen"], [/\bkannst\b/g, "können"]];

const germanFor: Record<string, RegExp> = {
  basket: /\b(Warenkorb|Korb|Kurb)\b/g, box: /\b(Kiste|Kistl)\b/g, boxes: /\b(Kisten|Kistln)\b/g, order: /\bBestellung\b/g,
  invoice: /\bRechnung\b/g, receipt: /\bRechnung\b/g, shop: /\bLaden\b/g, voucher: /\bGutschein\b/g, bike: /\bRad\b/g,
};

/** What a model would answer: the sample translation, bent to the language and its instructions. */
export function imitate(source: string, locale: string, voice: string, glossary: Record<string, string>, slips: boolean): string {
  const text = everything.get(source);
  if (!locale.startsWith("de")) return `[${locale}] ${source}`;
  if (!text) return source;
  // A model that slips has usually ignored the glossary as well.
  const slipped = slips && text.slip;
  let out = slipped || text.de;
  const wanted = voice.toLowerCase();
  if (/formal "?sie|say ["“„]?sie|per sie|höflich/.test(wanted)) for (const [from, to] of formal) out = out.replace(from, to);
  if (locale.includes("-x-") || /mundart|dialect|wien/.test(wanted)) {
    const rules = /thick|strong|broad|heavy|more dialect|stark|kräftig|breit|mehr dialekt/.test(wanted) ? thick : /light|subtle|leicht|dezent|hint/.test(wanted) ? soft : broad;
    // Placeholders and the plural syntax are not words.
    out = out.split(/(\{\{\s*\w+\s*\}\}|\{\w+, plural,)/).map((part, i) => (i % 2 ? part : rules.reduce((s, [from, to]) => s.replace(from, to), part))).join("");
  }
  for (const [term, target] of slipped ? [] : Object.entries(glossary)) {
    const german = germanFor[term.toLowerCase()];
    if (german && source.toLowerCase().includes(term.toLowerCase())) out = out.replace(german, target);
  }
  return out;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

export function startFakes(port = 0, initial: Partial<Control> = {}) {
  const control: Control = { aiDelay: 0, aiStatus: 0, aiSlips: true, aiLosses: 0, aiGarbled: 0, gitDown: false, gitLoginExpired: false, revision: 2, ...initial };
  const codes = new Map<string, string>();
  const objects = new Map<string, ArrayBuffer>();
  /** Who the sign-in page signs in next. */
  let nextPerson = "resi";

  async function ai(request: Request): Promise<Response> {
    const body = await request.json() as { messages: { content: string }[] };
    const system = body.messages[0]!.content;
    const input = JSON.parse(body.messages[1]!.content) as { targetLocale: string; variants?: number; entries: { key: string; source: string }[] };
    await Bun.sleep(control.aiDelay + (control.aiDelay ? input.entries.length * 15 : 0));
    if (control.aiStatus) return json({ error: "unavailable" }, control.aiStatus);
    const voice = /style instructions: ([\s\S]*?)(?:\n\n|$)/.exec(system)?.[1] ?? "";
    const glossary = JSON.parse(/glossary \(source -> target\): (\{.*\})/.exec(system)?.[1] ?? "{}") as Record<string, string>;
    const answer: Record<string, unknown> = {};
    // With a handful of texts a model takes its time; slips happen in the long batches of a run, each from one part of the app.
    const slips = control.aiSlips && input.entries.length > 6 && new Set(input.entries.map(entry => entry.key.split(".")[0])).size === 1;
    for (const { key, source } of input.entries.slice(control.aiLosses)) {
      const plain = imitate(source, input.targetLocale, voice, glossary, false);
      if (input.variants) {
        const shorter = plain.replace(/^(Bitte|Noch) /, "").replace(/[.!]$/, "");
        const warmer = /[.!?}]$/.test(plain) ? plain : `${plain}!`;
        answer[key] = [plain, warmer, shorter, `${plain.replace(/[.!]$/, "")}, gell?`];
      } else {
        answer[key] = imitate(source, input.targetLocale, voice, glossary, slips);
      }
    }
    const content = JSON.stringify(answer);
    if (control.aiGarbled > 0) { control.aiGarbled--; return json({ choices: [{ finish_reason: "length", message: { content: content.slice(0, -5) } }] }); }
    return json({ choices: [{ message: { content } }] });
  }

  function git(path: string, search: URLSearchParams, wrap: (repo: Repo) => unknown): Response {
    if (control.gitDown) return json({ message: "Bad gateway" }, 502);
    const users = /^\/users\/([^/]+)\/repos$/.exec(path);
    if (path === "/user/repos" || users) {
      return json(repos.filter(repo => !users || repo.owner === users[1]).map(wrap));
    }
    const match = /^\/repos\/([^/]+)\/([^/]+)\/(branches|contents|git\/trees|git\/blobs)\/(.+)$/.exec(path);
    const repo = match && [...repos, ...unlisted].find(item => item.owner === match[1] && item.name === match[2]);
    if (!repo || (repo.private && search.get("anonymous"))) return json({ message: "Not found" }, 404);
    if (match![3] === "branches") {
      if (match![4] !== "main") return json({ message: "Not found" }, 404);
      const digit = repo.name === "hofladen" ? String(control.revision) : String(repo.name.length % 10);
      return json({ name: "main", commit: { sha: digit.repeat(40), id: digit.repeat(40) } });
    }
    if (match![3] === "git/trees") {
      const tree = filesOf(repo).map(({ path, sha, content }) => ({ path, sha, type: "blob", size: Buffer.byteLength(content) }));
      return match![4] === "main" ? json({ tree, truncated: false, page: 1, total_count: tree.length }) : json({ message: "Not found" }, 404);
    }
    if (match![3] === "git/blobs") {
      const file = filesOf(repo).find(item => item.sha === match![4]);
      return file ? json({ encoding: "base64", size: Buffer.byteLength(file.content), content: Buffer.from(file.content).toString("base64") }) : json({ message: "Not found" }, 404);
    }
    if (match![4] !== "catalog.json" || !repo.texts || search.get("ref") !== "main") return json({ message: "Not found" }, 404);
    return json({ encoding: "base64", content: Buffer.from(JSON.stringify(catalogOf(repo.texts(control)))).toString("base64") });
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    idleTimeout: 120,
    async fetch(request) {
      const url = new URL(request.url);
      const { pathname: path, searchParams } = url;
      if (path === "/control") {
        if (request.method === "POST") {
          const { person, ...change } = await request.json() as Partial<Control> & { person?: string };
          Object.assign(control, change);
          if (person) nextPerson = person;
        }
        return json(control);
      }
      if (path === "/v1/models") return json({ data: ["schmaeh-klein", "schmaeh-gross", "kaffeehaus-7b"].map(id => ({ id })) });
      if (path === "/v1/chat/completions") return await ai(request);

      if (path === "/oidc/.well-known/openid-configuration") {
        return json({
          issuer: `${url.origin}/oidc`, authorization_endpoint: `${url.origin}/oidc/auth`,
          token_endpoint: `${url.origin}/oidc/token`, userinfo_endpoint: `${url.origin}/oidc/me`,
        });
      }
      if (path === "/oidc/auth") {
        const back = new URL(searchParams.get("redirect_uri")!);
        const code = randomBytes(8).toString("hex");
        codes.set(code, nextPerson);
        back.searchParams.set("code", code);
        back.searchParams.set("state", searchParams.get("state")!);
        return Response.redirect(back.href, 302);
      }
      if (path === "/oidc/token") {
        const form = new URLSearchParams(await request.text());
        const who = codes.get(form.get("code") ?? "") ?? /refresh-(\w+)/.exec(form.get("refresh_token") ?? "")?.[1];
        return who ? json({ access_token: `access-${who}`, refresh_token: `refresh-${who}`, expires_in: 86_400 }) : json({ error: "invalid_grant" }, 400);
      }
      if (path === "/oidc/me") {
        const who = /access-(\w+)/.exec(request.headers.get("Authorization") ?? "")?.[1] ?? "resi";
        const person = people[who]!;
        return json({
          sub: `user-${who}`, name: person.name, email: person.email, username: person.username,
          identities: { gitea: { userId: person.username, details: { id: person.username, name: person.name, rawData: { userInfo: { login: person.username } } } } },
        });
      }
      if (/^\/api\/my-account\/identities\/\w+\/access-token$/.test(path)) {
        return control.gitLoginExpired ? json({ error: "expired" }, 404) : json({ accessToken: "git-token" });
      }

      if (path.startsWith(`/${bucketName}/`)) {
        if (request.method === "PUT") { objects.set(path, await request.arrayBuffer()); return new Response(null, { headers: { ETag: '"1"' } }); }
        const object = objects.get(path);
        return object ? new Response(object) : new Response("<Error><Code>NoSuchKey</Code><Message>Not there</Message></Error>", { status: 404, headers: { "Content-Type": "application/xml" } });
      }

      if (!request.headers.get("Authorization")) searchParams.set("anonymous", "1");
      const listed = (repo: Repo) => ({
        full_name: `${repo.owner}/${repo.name}`, name: repo.name, owner: { login: repo.owner }, default_branch: "main",
        private: Boolean(repo.private), html_url: `${url.origin}/${repo.owner}/${repo.name}`, description: repo.description,
      });
      if (path.startsWith("/api/v1/")) return git(path.slice(7), searchParams, listed);
      if (path.startsWith("/github/")) return git(path.slice(7), searchParams, listed);
      return new Response("Not here", { status: 404 });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, port: server.port!, control, stop: () => server.stop(true) };
}
