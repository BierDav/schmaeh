# Schmaeh

Schmaeh reads translation dictionaries from Git and serves published translations to running applications. Its first integration is Heller (Paperless), which uses Solid and `@solid-primitives/i18n`.

The application uses Solid.js 2.0, Bun, and PostgreSQL.

Licensed under the [Apache License, Version 2.0](LICENSE).

## Develop

With Bun 1.4 and PostgreSQL installed:

```sh
bun install --frozen-lockfile
createdb schmaeh
cp .env.example .env
bun run start     # API, including GET /api/health
bun run dev       # in a second terminal; serves Solid with hot reload
```

Use `bun run build` to produce the UI in `dist/`; the Bun server serves that build at `/`. Run `bun run check` to type-check.
