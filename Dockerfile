FROM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY packages/client/package.json packages/client/package.json
RUN bun install --frozen-lockfile

COPY . .
RUN bun run check && bun test && bun run build \
    && bun build --target=bun --outdir=runtime server/index.ts server/migrate.ts

FROM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
WORKDIR /app
ENV HOST=0.0.0.0 PORT=3000
ARG SCHMAEH_COMMIT=
ENV SCHMAEH_COMMIT=$SCHMAEH_COMMIT
COPY --from=build /app/dist ./dist
COPY --from=build /app/runtime ./server
COPY server/schema.sql ./server/schema.sql
COPY LICENSE ./LICENSE
COPY docs/UNICODE-LICENSE.txt ./UNICODE-LICENSE.txt
USER bun
EXPOSE 3000
CMD ["bun", "server/index.js"]
