import { createHash } from "node:crypto";
import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";
import { canonical } from "./packages/client/src/protocol.js";
import { languageNames } from "./shared/language-names.js";
import { createCatalog } from "./src/i18n/catalog.js";
import english from "./src/i18n/en.json" with { type: "json" };

export default defineConfig({
  define: {
    __SCHMAEH_LANGUAGES__: JSON.stringify(languageNames()),
    __SCHMAEH_CATALOG__: JSON.stringify(createHash("sha256").update(canonical(createCatalog(english))).digest("hex")),
  },
  plugins: [solid()],
  server: {
    proxy: { "/api": `http://127.0.0.1:${Bun.env.PORT ?? "3000"}`, "/v1": `http://127.0.0.1:${Bun.env.PORT ?? "3000"}` },
  },
});
