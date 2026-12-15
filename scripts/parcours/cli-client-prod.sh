#!/bin/bash
# Preuve en production du CLI CLIENT `builder` avec un vrai compte client (compte d'essai du coffre), jamais celui de Robert :
#   1. `veridian login` dans un HOME jetable (device flow), approuvé dans un vrai Chromium par lourd --navigateur ;
#   2. les commandes `builder` passées en argument, jouées avec cette connexion (porte MCP du Hub, espace du compte) ;
#   3. `veridian logout` (révoque au Hub) et HOME jetable effacé, même en cas d'échec.
# Usage : scripts/parcours/cli-client-prod.sh <etiquette> -- <commande builder> [; <commande builder> …]
#   ex. : scripts/parcours/cli-client-prod.sh cli-1 -- 'outils' 'projets' 'publication <projet>'
# Captures dans captures/<etiquette>/. Codes : 0 toutes les commandes jouées (chacune rend son propre code), 2 non abouti.
set -uo pipefail
ETQ="${1:?etiquette}"; shift
[ "${1:-}" = -- ] && shift
if [ "${ETQ}" = --noeud ]; then # côté nœud, dans le conteneur Playwright de lourd
  OUTD="$1"; P=$(mktemp -d); (cd "$P" && npm i --silent --no-save playwright-core@1.56.1 >/dev/null 2>&1) || { echo "NON ABOUTI : playwright-core non installé"; exit 2; }
  CH=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1); [ -x "$CH" ] || { echo "NON ABOUTI : Chromium absent de l'image"; exit 2; }
  rm -rf "captures/$OUTD"; CH="$CH" PW="$P" OUT="captures/$OUTD" node scripts/parcours/approuver-appareil.mjs; exit $?
fi
cd "$(git rev-parse --show-toplevel)" || exit 2
set -a; . "$HOME/credentials/.all-creds.env"; set +a
export ESSAI_EMAIL="${BUILDER_ESSAI_EMAIL:?compte d essai absent du coffre}" ESSAI_MDP="${BUILDER_ESSAI_MDP:?}"
VERIDIAN="$(command -v veridian || echo "$HOME/.local/bin/veridian")"
H=$(mktemp -d); LOG="$H/login.log"
menage() { HOME="$H" "$VERIDIAN" logout >/dev/null 2>&1; rm -rf "$H"; }
trap menage EXIT
HOME="$H" BROWSER=true "$VERIDIAN" login >"$LOG" 2>&1 &
PID=$!
for _ in $(seq 1 30); do grep -q "Ou directement" "$LOG" && break; sleep 1; done
export URL_APPAREIL="$(sed -n 's/^Ou directement : //p' "$LOG" | head -1)"
[ -n "$URL_APPAREIL" ] || { echo "NON ABOUTI : veridian login n'a pas donné d'adresse d'appareil"; cat "$LOG"; exit 2; }
lourd --navigateur --secrets ESSAI_EMAIL,ESSAI_MDP,URL_APPAREIL bash scripts/parcours/cli-client-prod.sh --noeud "$ETQ"; RC=$?
CLE=$(printf '%s' "$PWD" | sha256sum | cut -c1-10)
mkdir -p "captures/$ETQ"
for n in rise node02; do
  rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=8" "$n:/home/ubuntu/lourd/$(basename "$PWD")-nav-$CLE/captures/$ETQ/" "captures/$ETQ/" 2>/dev/null && break
done
[ "$RC" -eq 0 ] || { echo "NON ABOUTI : approbation de l'appareil (code $RC)"; kill "$PID" 2>/dev/null; exit 2; }
wait "$PID" || { echo "NON ABOUTI : veridian login n'a pas reçu de jeton"; cat "$LOG"; exit 2; }
echo "== connecté : $(HOME="$H" "$VERIDIAN" whoami | sed -E 's/^[^ ]+@[^ ]+/<compte d essai>/')"
for c in "$@"; do
  echo "== builder $c"
  # shellcheck disable=SC2086
  HOME="$H" python3 cli/builder $c; echo "   [code $?]"
done
