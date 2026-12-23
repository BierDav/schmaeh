import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { makeTranslator } from "../server/ai";
import { aiProblem } from "../server/problems";

const good = { choices: [{ message: { content: JSON.stringify({ "app.title": "Dateien" }) } }] };
const says = (content: unknown, finish_reason?: string) => ({ choices: [{ message: { content }, finish_reason }] });

/** Asks for one text; the service gives [answers] in turn. Says what came back, how often it was asked and what was logged. */
async function ask(...answers: (object | string | Error | number)[]) {
  let calls = 0;
  const bodies: unknown[] = [];
  const translate = makeTranslator({ baseUrl: "https://ai.test/v1", apiKey: "sk-secret", model: "small" }, (async (_url: string, init: RequestInit) => {
    const answer = answers[calls++]!;
    bodies.push(init.body);
    if (answer instanceof Error) throw answer;
    return typeof answer === "number" ? new Response(null, { status: answer }) : new Response(typeof answer === "string" ? answer : JSON.stringify(answer));
  }) as unknown as typeof fetch);
  const result = await translate("en", "de", [{ key: "app.title", source: "Files", format: "text", placeholders: [] }]).catch((cause: unknown) => aiProblem(cause));
  return { result, calls, same: new Set(bodies).size === 1, log: warn.mock.calls.map(call => String(call[0])) };
}

let warn: ReturnType<typeof spyOn<Console, "warn">>;
beforeEach(() => { warn = spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

test("a usable answer is asked for once and logs nothing", async () => {
  expect(await ask(good)).toEqual({ result: { "app.title": "Dateien" }, calls: 1, same: true, log: [] });
});

test.each([
  ["a code fence", says("```json\n{}\n```"), "Unrecognized token"],
  ["a raw line break", says('{"app.title":"Private\nwords"}'), "Unterminated string"],
  ["an answer that was cut off", says('{"app.title":"Private', "length"), 'finish reason "length"'],
  ["a list", says("[]"), "not a JSON object"],
  ["no text", says(null, "content_filter"), 'no text, finish reason "content_filter"'],
  ["a response without choices", {}, "no text"],
  ["a web page", "<html>Private</html>", "The response is not JSON"],
])("asks once more after %s, and says why", async (_, bad, why) => {
  const { result, calls, same, log } = await ask(bad, good);
  expect({ result, calls, same }).toEqual({ result: { "app.title": "Dateien" }, calls: 2, same: true });
  expect(log).toHaveLength(1);
  expect(log[0]).toContain(why);
  expect(log[0]).toContain('1 texts, de, model "small". Asking once more.');
  expect(log[0]).not.toMatch(/Private|sk-secret/);
});

test("gives up after the second unusable answer", async () => {
  const { result, calls, log } = await ask(says("Sorry"), says("Sorry"), good);
  expect([result, calls]).toEqual(["ai_failed", 2]);
  expect(log.map(line => line.split(". ").at(-1))).toEqual(["Asking once more.", "Giving up."]);
});

test("does not ask again where that cannot help", async () => {
  expect(await ask(401, good)).toMatchObject({ result: "ai_key", calls: 1, log: [] });
  expect(await ask(429, good)).toMatchObject({ result: "ai_limit", calls: 1, log: [] });
  expect(await ask(503, good)).toMatchObject({ result: "ai_down", calls: 1, log: [] });
  expect(await ask(new DOMException("The operation timed out.", "TimeoutError"), good)).toMatchObject({ result: "ai_down", calls: 1, log: [] });
});
