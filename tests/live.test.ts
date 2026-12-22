import { expect, test } from "bun:test";
import { coalesce } from "../src/live";

test("a burst of live events refreshes once at a time, then once more for the latest state", async () => {
  let runs = 0;
  let active = 0;
  let peak = 0;
  const refresh = coalesce(async () => {
    runs++;
    peak = Math.max(peak, ++active);
    await Bun.sleep(5);
    active--;
  });
  for (let i = 0; i < 20; i++) refresh();
  await Bun.sleep(40);
  expect({ runs, peak }).toEqual({ runs: 2, peak: 1 });
});

test("a failed refresh does not block the next one", async () => {
  let runs = 0;
  const refresh = coalesce(async () => {
    runs++;
    throw new Error("offline");
  });
  refresh();
  await Bun.sleep(5);
  refresh();
  await Bun.sleep(5);
  expect(runs).toBe(2);
});
