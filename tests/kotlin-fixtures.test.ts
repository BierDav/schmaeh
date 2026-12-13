import { expect, test } from "bun:test";
import { readCatalog, sha } from "../server/api";
import { canonical } from "../packages/client/src/protocol";

// The Kotlin Gradle plugin converts catalog/strings.xml into this catalog and must produce the same digest.
test("Kotlin catalog fixture is accepted by the server and has the expected digest", async () => {
  const catalog = readCatalog(await Bun.file(`${import.meta.dir}/fixtures/catalog/catalog.json`).json());
  expect(catalog).toBeDefined();
  const digest = sha(canonical(catalog));
  expect(digest).toBe((await Bun.file(`${import.meta.dir}/fixtures/catalog/catalog.sha256`).text()).trim());
});
