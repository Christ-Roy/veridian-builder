# Image de prod de Veridian Builder (apps/web/client, Next.js standalone).
# Construite par la CI uniquement (jamais de docker build sur un noeud).
# syntax=docker/dockerfile:1

FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g bun@1.3.1

COPY . .
RUN bun install --frozen-lockfile

# Seuls les NEXT_PUBLIC_* publics sont figes au build (inlines dans le bundle). Aucun secret ici :
# SKIP_ENV_VALIDATION saute la validation de src/env.ts au build ; elle reprend au demarrage avec l'environnement reel.
ARG NEXT_PUBLIC_SITE_URL=https://builder.app.veridian.site
ARG NEXT_PUBLIC_VERIDIAN_HUB_URL=https://app.veridian.site
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_VERIDIAN_HUB_URL=$NEXT_PUBLIC_VERIDIAN_HUB_URL \
    SKIP_ENV_VALIDATION=1 \
    STANDALONE_BUILD=true \
    NODE_ENV=production
RUN cd apps/web/client && bun run build:standalone

# Migrations Drizzle autonomes : migrer.mjs, ses fichiers SQL et ses deux seules dependances, recopiees depuis
# l'installation figee (memes versions que l'app). Lancees par la tache prestart du job : node /opt/migrer/migrer.mjs
RUN mkdir -p /opt/migrer/node_modules /opt/migrer/packages/db \
    && cp migrer.mjs /opt/migrer/ \
    && cp -r packages/db/drizzle /opt/migrer/packages/db/ \
    && cp -rL node_modules/drizzle-orm node_modules/postgres /opt/migrer/node_modules/ \
    && cd /opt/migrer && node -e "import('drizzle-orm/postgres-js/migrator').then(()=>import('postgres')).then(()=>console.log('migrer: dependances resolues'))"

FROM node:22-slim AS runner
WORKDIR /app
# Commit servi (sha7), passé par la CI : /api/health le rend, la CI le relit sur l'URL publique après déploiement.
ARG VERIDIAN_VERSION=dev
ENV VERIDIAN_VERSION=$VERIDIAN_VERSION \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

RUN groupadd --system --gid 1001 nextjs && useradd --system --uid 1001 --gid nextjs --no-create-home nextjs

# VER-266 : npm/npx ne servent pas en exécution ; leur copie embarquée de cross-spawn 7.0.6 portait CVE-2026-137199.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=build --chown=nextjs:nextjs /app/apps/web/client/.next/standalone ./
COPY --from=build --chown=nextjs:nextjs /opt/migrer /opt/migrer
# Relais des ateliers (apps/relais, TypeScript sans transpilation) : lancé par la tâche builder-relais du job, jamais par défaut.
COPY --from=build --chown=nextjs:nextjs /app/apps/relais/src /opt/relais/src

# Racine en lecture seule (readonly_rootfs) : le job monte un tmpfs sur ce dossier pour le cache Next (images, ISR).
RUN rm -rf apps/web/client/.next/cache && mkdir -p apps/web/client/.next/cache && chown nextjs:nextjs apps/web/client/.next/cache

USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/client/server.js"]
