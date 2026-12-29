# Schmäh

Git catalogs are the source for translation imports. Published translations
are consumed through the client protocol. Before changing that boundary,
read the [protocol](docs/protocol.md) and check `server/`, `shared/`,
`packages/client/` and the CLI together.

Use Bun. Run `bun run check` and `bun test`, plus `bun run build` for
the web UI or `bun run build:sdk` for the client. Follow the [README](README.md)
for local setup. Keep verification separate from publishing live translations.
