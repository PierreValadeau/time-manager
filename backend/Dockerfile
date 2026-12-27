# Production image. Local development keeps Dockerfile.dev (hot reload, dev dependencies)

# 1. Build: every dependency, Prisma client generated, TypeScript compiled
FROM node:24-slim AS build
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

# 2. One-off job of each deployment: migrations, then the admin seed if asked.
# Separate target because the Prisma CLI is a dev dependency, kept out of the runtime image
FROM build AS migrate
# prisma, and tsx for the seed, without npx
ENV PATH=/app/node_modules/.bin:$PATH
USER node
CMD ["prisma", "migrate", "deploy"]

# 3. Production dependencies only, plus the client generated in step 1.
# --legacy-peer-deps: otherwise npm pulls the Prisma CLI and TypeScript, peers of @prisma/client (130 MB)
FROM node:24-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

# 4. Runtime: compiled code and production dependencies, run as the unprivileged node user
FROM node:24-slim AS runtime
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
# Owned by root, so the app cannot modify its own code
COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
# No curl in the slim image: Node's fetch does the probe
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# node directly, not npm start: SIGTERM reaches the app on docker stop
CMD ["node", "dist/index.js"]
