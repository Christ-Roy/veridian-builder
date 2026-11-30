# Image de l'atelier : démon + gabarit Next.js/Tailwind avec node_modules pré-installés.
# Construite par la CI (.github/workflows/atelier-image.yml), jamais à la main sur un nœud.
# Un projet reçoit une copie du gabarit au premier démarrage (aucun cache partagé entre projets).

FROM node:22-bookworm-slim AS base
ENV NODE_ENV=production \
    npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false

# git : chaque tour de l'IA prend un commit (base de l'annulation). Le 30/11, l'image n'avait pas git : tout commit
# échouait (`git_echec`), donc toute écriture par MCP (`atelier_erreur`).
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g bun@1.3.1 \
 && npm cache clean --force

# Démon : dépendances de production seulement (ws, @lydell/node-pty avec binaires précompilés linux-x64)
WORKDIR /opt/atelier/daemon
COPY package.json tsconfig.json ./
COPY src ./src
RUN npm install --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# Gabarit : node_modules installés à la construction de l'image
WORKDIR /opt/atelier/template
COPY template/ ./
# Préchargement d'Onlook servi par le projet lui-même (/onlook-preload-script.js) : sans lui, l'éditeur n'établit pas son
# canal avec l'aperçu (30/11 : « view.getTheme is not a function », l'injection à chaud par l'éditeur échouant en silence).
COPY --from=preload onlook-preload-script.js ./public/onlook-preload-script.js
RUN npm install --include=dev --no-audit --no-fund \
 && npm cache clean --force

# Utilisateur non root ; le projet vit dans /workspace (volume persistant par projet)
RUN groupadd --system --gid 10001 atelier \
 && useradd --system --uid 10001 --gid 10001 --home-dir /workspace --shell /bin/sh atelier \
 && mkdir -p /workspace \
 && chown -R atelier:atelier /workspace

USER atelier
WORKDIR /workspace
ENV ATELIER_ROOT=/workspace \
    ATELIER_TEMPLATE=/opt/atelier/template \
    ATELIER_PORT=8080
EXPOSE 8080

# Les variables ATELIER_PROJECT_ID et ATELIER_KEY sont posées par le job Nomad (jamais dans l'image).
ENTRYPOINT ["node", "--experimental-strip-types", "/opt/atelier/daemon/src/main.ts"]
