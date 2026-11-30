#!/bin/bash
# Parcours réel de Builder en production dans un vrai Chromium, lancé par `lourd --navigateur` (jamais sur le bastion).
# Usage : scripts/parcours/parcours-prod.sh [etiquette]   → captures dans captures/<etiquette>/, code 0 VRAI, 1 FAUX, 2 NON ABOUTI.
# Secrets lus dans le coffre et passés en mémoire (--secrets) : compte de test, lien d'invitation facultatif.
set -uo pipefail
ETQ="${1:-parcours-$(date +%Y%m%d-%H%M)}"
if [ "${2:-}" = --noeud ]; then # côté nœud, dans le conteneur Playwright de lourd
  P=$(mktemp -d); (cd "$P" && npm i --silent --no-save playwright-core@1.56.1 >/dev/null 2>&1) || { echo "NON ABOUTI : playwright-core non installé"; exit 2; }
  CH=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1); [ -x "$CH" ] || { echo "NON ABOUTI : Chromium absent de l'image"; exit 2; }
  rm -rf "captures/$ETQ"; CH="$CH" PW="$P" OUT="captures/$ETQ" node scripts/parcours/parcours-prod.mjs; exit $?
fi
cd "$(git rev-parse --show-toplevel)" || exit 2
set -a; . "$HOME/credentials/.all-creds.env"; set +a
export ESSAI_EMAIL="${BUILDER_ESSAI_EMAIL:?}" ESSAI_MDP="${BUILDER_ESSAI_MDP:?}" ESSAI_INVITE="${BUILDER_ESSAI_INVITE:-}"
lourd --navigateur --secrets ESSAI_EMAIL,ESSAI_MDP,ESSAI_INVITE bash scripts/parcours/parcours-prod.sh "$ETQ" --noeud; RC=$?
CLE=$(printf '%s' "$PWD" | sha256sum | cut -c1-10)
mkdir -p "captures/$ETQ"
for n in rise node02; do
  rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=8" "$n:/home/ubuntu/lourd/$(basename "$PWD")-nav-$CLE/captures/$ETQ/" "captures/$ETQ/" 2>/dev/null && break
done
[ -f "captures/$ETQ/journal.json" ] || { echo "NON ABOUTI : captures non rapatriées" >&2; exit 2; }
echo "captures : $PWD/captures/$ETQ ($(ls "captures/$ETQ" | wc -l) fichiers)"
exit "$RC"
