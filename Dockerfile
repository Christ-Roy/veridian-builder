# Image de prod de Veridian Builder (apps/web/client, Next.js standalone).
# Construite par la CI uniquement (jamais de docker build sur un noeud).
# syntax=docker/dockerfile:1

FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g bun@1.3.1

# Dependances d'abord (couche cachee tant que les manifestes ne bougent pas)
COPY . .
RUN bun install --frozen-lockfile

# Seuls les NEXT_PUBLIC_* publics sont figes au build (inlines dans le bundle).
# Aucun secret ici : SKIP_ENV_VALIDATION saute la validation de src/env.ts au build,
# elle reprend au demarrage du serveur avec l'environnement reel.
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ARG NEXT_PUBLIC_SUPABASE_URL=http://localhost
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=build
ARG NEXT_PUBLIC_HOSTING_DOMAIN
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_HOSTING_DOMAIN=$NEXT_PUBLIC_HOSTING_DOMAIN \
    SKIP_ENV_VALIDATION=1 \
    STANDALONE_BUILD=true \
    NODE_ENV=production
RUN cd apps/web/client && bun run build:standalone

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

RUN groupadd --system --gid 1001 nextjs && useradd --system --uid 1001 --gid nextjs --no-create-home nextjs

COPY --from=build --chown=nextjs:nextjs /app/apps/web/client/.next/standalone ./

# Racine en lecture seule (readonly_rootfs) : le cache Next (images, ISR) va dans /tmp.
RUN rm -rf apps/web/client/.next/cache \
    && ln -s /tmp/next-cache apps/web/client/.next/cache

USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/client/server.js"]
