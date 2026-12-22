FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN NEXT_STANDALONE=1 npm run build
# Bundle the existing CLI scripts, sharing the native driver with Next.js.
RUN ./node_modules/.bin/esbuild src/db/migrate.ts src/db/seed.ts --bundle --platform=node --external:better-sqlite3 --outdir=.next/standalone
# better-sqlite3 ships glibc binaries for Linux x64 and arm64.
RUN find .next/standalone/node_modules/better-sqlite3/prebuilds -type f ! -name "linux-$(node -p process.arch).node" -delete

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 FINANCE_DB_PATH=/app/data/finance.db
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/drizzle ./drizzle
RUN mkdir -p data .next/cache && chown node:node data .next/cache
USER node
RUN node -e "require('better-sqlite3')(':memory:').close()"
EXPOSE 3000
CMD ["sh", "-c", "node migrate.js && exec node server.js"]
