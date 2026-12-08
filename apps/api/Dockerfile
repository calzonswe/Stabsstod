# ---- build stage: full toolchain, never shipped ----
FROM node:22-alpine AS build
WORKDIR /app
ENV PNPM_HOME=/root/.local/share/pnpm
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.18.0 --activate
# Manifests first so the dependency layer is cached across source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json drizzle.config.ts ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
RUN pnpm install --frozen-lockfile
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
COPY apps/api ./apps/api
COPY drizzle ./drizzle
RUN pnpm --filter @stabsstod/web build \
 && pnpm --filter @stabsstod/api build \
 && pnpm --filter @stabsstod/api deploy --prod /out

# ---- runtime stage: production node_modules + bundle only ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/drizzle \
    WEB_DIST=/app/web \
    MAPS_DIR=/app/data/maps \
    ATTACHMENTS_DIR=/data/attachments
# @node-rs/argon2 ships per-platform binaries; this install (on alpine/musl)
# fetched the musl one. Files are root-owned and read-only to the app.
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/web/dist ./web
COPY --from=build /app/drizzle ./drizzle
COPY apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Writable data dirs owned by the unprivileged user (new volumes inherit this).
RUN mkdir -p /data/attachments /app/data/maps /app/data/places && chown node:node /data/attachments
USER node
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["serve"]
