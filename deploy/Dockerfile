# Pachetele platformei pentru server (o singură rețetă, trei pachete):
#   docker build -f deploy/Dockerfile --target api    -t sesizo-api .
#   docker build -f deploy/Dockerfile --target public -t sesizo-public .
#   docker build -f deploy/Dockerfile --target staff  -t sesizo-staff .
# Versiunile sunt fixe: același cod dă mereu același pachet.

ARG NODE_IMAGE=node:24.21.0-bookworm-slim

# ---------- Unelte comune ----------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1 \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# ---------- Toate dependențele + compilarea ----------
FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# Numele produsului vine din configurare, la pornire; aici doar o valoare pentru compilare.
# Adresa internă a API-ului se fixează la compilare (redirecționarea /api/* a portalului și a
# panoului): în containere, API-ul e serviciul „api”.
# Harta: fișierul de pe serverul nostru (deploy/harta.sh). Adresa intră în paginile construite.
ARG MAP_TILE_URL=/date-harta/romania.pmtiles
ENV PRODUCT_NAME=Sesizo NEXT_OUTPUT=standalone API_INTERNAL_URL=http://api:3001 \
  NEXT_PUBLIC_MAP_TILE_URL=$MAP_TILE_URL
RUN pnpm --filter @sesizo/api build \
 && pnpm --filter @sesizo/public build \
 && pnpm --filter @sesizo/staff build \
 && pnpm --filter @sesizo/site build

# ---------- Doar dependențele de producție ale API-ului ----------
FROM base AS api-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --filter "@sesizo/api..."

# ---------- API (și migrațiile bazei de date) ----------
FROM base AS api
ENV NODE_ENV=production
COPY --from=api-deps /app/node_modules ./node_modules
COPY --from=api-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=api-deps /app/packages/db/node_modules ./packages/db/node_modules
COPY packages/db/package.json packages/db/
COPY packages/db/src packages/db/src
COPY packages/db/drizzle packages/db/drizzle
COPY packages/shared packages/shared
COPY apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
# Pozele cetățenilor (volum pe server, inclus în copiile de siguranță).
RUN mkdir -p /data/uploads && chown node:node /data/uploads
ENV STORAGE_DIR=/data/uploads API_HOST=0.0.0.0
WORKDIR /app/apps/api
# Nu rulăm ca administrator în container.
USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# ---------- Portalul cetățeanului ----------
FROM ${NODE_IMAGE} AS public
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 BRAND_DIR=/app/brand
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/public/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/public/.next/static ./apps/public/.next/static
# Logo-ul produsului (folderul ales prin PRODUCT_BRAND).
COPY --chown=node:node brand ./brand
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "apps/public/server.js"]

# ---------- Panoul personalului ----------
FROM ${NODE_IMAGE} AS staff
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3002 BRAND_DIR=/app/brand
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/staff/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/staff/.next/static ./apps/staff/.next/static
# Logo-ul produsului (folderul ales prin PRODUCT_BRAND).
COPY --chown=node:node brand ./brand
USER node
EXPOSE 3002
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3002/login').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "apps/staff/server.js"]

# ---------- Site-ul de prezentare ----------
FROM ${NODE_IMAGE} AS site
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3004 BRAND_DIR=/app/brand
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/site/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/site/.next/static ./apps/site/.next/static
COPY --chown=node:node brand ./brand
USER node
EXPOSE 3004
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3004/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "apps/site/server.js"]

# ---------- Serverul din față: Caddy cu limite de cereri ----------
FROM caddy:2.11.7-builder AS caddy-build
RUN xcaddy build \
  --with github.com/mholt/caddy-ratelimit@5625512f24f6f59d6f64fb3aafe5eecff0b286db

FROM caddy:2.11.7 AS caddy
COPY --from=caddy-build /usr/bin/caddy /usr/bin/caddy
COPY deploy/Caddyfile /etc/caddy/Caddyfile
