#!/bin/bash
# Parcours réel de Builder en production dans un vrai Chromium, lancé par `lourd --navigateur` (jamais sur le bastion).
# Usage : scripts/parcours/parcours-prod.sh [etiquette]   → captures dans captures/<etiquette>/, code 0 VRAI, 1 FAUX, 2 NON ABOUTI.
# Secrets lus dans le coffre et passés en mémoire (--secrets) : compte de test, lien d'invitation et clé IA facultatifs.
set -uo pipefail
ETQ="${1:-parcours-$(date +%Y%m%d-%H%M)}"
if [ "${2:-}" = --noeud ]; then # côté nœud, dans le conteneur Playwright de lourd
  P=$(mktemp -d); (cd "$P" && npm i --silent --no-save playwright-core@1.56.1 >/dev/null 2>&1) || { echo "NON ABOUTI : playwright-core non installé"; exit 2; }
  CH=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | head -1); [ -x "$CH" ] || { echo "NON ABOUTI : Chromium absent de l'image"; exit 2; }
  rm -rf "captures/$ETQ"; CH="$CH" PW="$P" OUT="captures/$ETQ" node scripts/parcours/parcours-prod.mjs; exit $?
fi
cd "$(git rev-parse --show-toplevel)" || exit 2
set -a; . "$HOME/credentials/.all-creds.env"; set +a
# PARCOURS_COMPTE=E2E : compte de test e2e-sso (son organisation est marquée de test au Hub, donc portée par le jeton
# OIDC ; un vrai compte n'en porte aucune tant que ROLE_PORTE est fermé). Défaut : le compte d'essai réel.
C="${PARCOURS_COMPTE:-ESSAI}"; V_EMAIL="BUILDER_${C}_EMAIL"; V_MDP="BUILDER_${C}_MDP"; V_INVITE="BUILDER_${C}_INVITE"
export ESSAI_EMAIL="${!V_EMAIL:?compte $C absent du coffre}" ESSAI_MDP="${!V_MDP:?}" ESSAI_INVITE="${!V_INVITE:-}"
# Question à l'assistant (facultative) : PARCOURS_IA=1 branche au compte d'essai, par le Hub, la clé du modèle gratuit
# du coffre (0 $, celle de la batterie du Hub), le temps du parcours.
IA_CLE=""; IA_MODELE=""
if [ "${PARCOURS_IA:-0}" = 1 ]; then IA_CLE="${OPENROUTER_API_KEY:?}"; IA_MODELE="${PARCOURS_IA_MODELE:-nvidia/nemotron-3-ultra-550b-a55b:free}"; fi
export IA_CLE IA_MODELE PARCOURS_SANS_IA="${PARCOURS_SANS_IA:-0}"
# PARCOURS_DONNEES=1 : clés du site de démonstration commerce-demo (passerelle mutualisée), lues dans le coffre du
# bastion et passées en mémoire au navigateur ; jamais ASD.
BOUTIQUE_CLE_PUBLIQUE=""; BOUTIQUE_CLE_PRIVEE=""
if [ "${PARCOURS_DONNEES:-0}" = 1 ] || [ "${PARCOURS_POC:-0}" = 1 ]; then
    BOUTIQUE_CLE_PUBLIQUE="$(sed -n 's/^PASSERELLE_CLE_PUBLIQUE=//p' "$HOME/credentials/passerelle/commerce-demo.env")"
    BOUTIQUE_CLE_PRIVEE="$(sed -n 's/^PASSERELLE_CLE_PRIVEE=//p' "$HOME/credentials/passerelle/commerce-demo.env")"
fi
export BOUTIQUE_CLE_PUBLIQUE BOUTIQUE_CLE_PRIVEE
# ATELIER_ATTENDU=1 : le compte d'essai doit voir l'aperçu réel (iframe p-<projet>). Passé en préfixe de la commande :
# lourd ne transmet que --secrets, pas l environnement : `env` en tête de commande.
AT="${ATELIER_ATTENDU:-0}"; AD="${APERCU_DELAI_MS:-600000}"
# Hors compte d'essai (ex. E2E) : garde « hors atelier » (voir parcours-prod.mjs), le parcours s'arrête si le compte est dans la porte.
HORS=0; [ "$C" != ESSAI ] && HORS=1
lourd --navigateur ${PARCOURS_SUR:+--sur "$PARCOURS_SUR"} --secrets ESSAI_EMAIL,ESSAI_MDP,ESSAI_INVITE,IA_CLE,IA_MODELE,PARCOURS_SANS_IA,BOUTIQUE_CLE_PUBLIQUE,BOUTIQUE_CLE_PRIVEE env ATELIER_ATTENDU="$AT" APERCU_DELAI_MS="$AD" PARCOURS_HORS_ATELIER="$HORS" PARCOURS_TOUR="${PARCOURS_TOUR:-0}" PARCOURS_EDITION="${PARCOURS_EDITION:-0}" PARCOURS_INLINE="${PARCOURS_INLINE:-0}" PARCOURS_DONNEES="${PARCOURS_DONNEES:-0}" PARCOURS_POC="${PARCOURS_POC:-0}" PARCOURS_SONDE_SESSION="${PARCOURS_SONDE_SESSION:-0}" POC_SLUG="${POC_SLUG:-poc-boutique}" PARCOURS_GARDER="${PARCOURS_GARDER:-0}" PARCOURS_SUPPRIMER="${PARCOURS_SUPPRIMER:-}" bash scripts/parcours/parcours-prod.sh "$ETQ" --noeud; RC=$?
CLE=$(printf '%s' "$PWD" | sha256sum | cut -c1-10)
mkdir -p "captures/$ETQ"
for n in rise node02; do
  rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=8" "$n:/home/ubuntu/lourd/$(basename "$PWD")-nav-$CLE/captures/$ETQ/" "captures/$ETQ/" 2>/dev/null && break
done
[ -f "captures/$ETQ/journal.json" ] || { echo "NON ABOUTI : captures non rapatriées" >&2; exit 2; }
echo "captures : $PWD/captures/$ETQ ($(ls "captures/$ETQ" | wc -l) fichiers)"
exit "$RC"
