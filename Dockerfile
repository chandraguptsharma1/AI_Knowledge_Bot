# Single image for API, bots and dashboard (different commands per service).
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps/api/package.json ./apps/api/package.json
COPY apps/dashboard/package.json ./apps/dashboard/package.json
COPY bots/package.json ./bots/package.json
# Dev dependencies are needed at runtime: services run TypeScript source via tsx.
RUN npm ci --include=dev --no-audit --no-fund

COPY . .

# Next.js bakes rewrite destinations at build time.
ARG API_INTERNAL_URL=http://api:4410
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
RUN npm run build -w @tkt/dashboard

RUN useradd --create-home --uid 10001 tkt && mkdir -p /app/output && chown -R tkt /app/output /app/apps/dashboard/.next
USER tkt

CMD ["npx", "tsx", "apps/api/src/server.ts"]
