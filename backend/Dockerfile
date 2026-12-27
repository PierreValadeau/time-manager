# Production image. Local development keeps Dockerfile.dev (hot reload, dev dependencies)

# 1. Build: every dependency, Prisma client generated, TypeScript compiled
FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
# Admin seed compiled too, so the migrate image needs neither tsx nor esbuild
RUN npx tsc -p prisma/tsconfig.json --noEmit false --outDir dist-seed

# 2. Production dependencies only, plus the client generated in step 1.
# --legacy-peer-deps: otherwise npm pulls the Prisma CLI and TypeScript, peers of @prisma/client (130 MB)
FROM node:24-bookworm-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

# 3. Same, but keeps the Prisma CLI (peer of @prisma/client) for the migrations
FROM build AS migrate-deps
RUN npm prune --omit=dev

# 4. Common base: only the node binary is copied, so npm, npx, corepack and yarn are in no layer
FROM debian:bookworm-slim AS base
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 1000 node && useradd --uid 1000 --gid node --create-home node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
WORKDIR /app
# Owned by root, so the app cannot modify its own code
COPY package.json ./

# 5. One-off job of each deployment: migrations, then the admin seed if asked
FROM base AS migrate
COPY --from=migrate-deps /app/node_modules ./node_modules
COPY prisma.config.ts ./
COPY prisma ./prisma
COPY --from=build /app/dist-seed ./dist
ENV PATH=/app/node_modules/.bin:$PATH
USER node
CMD ["prisma", "migrate", "deploy"]

# 6. Runtime (default target): compiled code and production dependencies
FROM base AS runtime
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# No curl in the slim image: Node's fetch does the probe
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# node directly, not npm start: SIGTERM reaches the app on docker stop
CMD ["node", "dist/index.js"]
