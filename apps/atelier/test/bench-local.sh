#!/bin/sh
# Banc local de bout en bout (à lancer par lourd, image node:22 avec npm). Tout est créé dans un dossier temporaire
# retiré en fin de commande : rien ne reste sur le nœud. Sortie : lignes JSON sur stdout, code 0/1/2 (voir e2e.ts).
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d /tmp/atelier-bench.XXXXXX)"
trap 'kill $DEMON_PID $DEV_PID 2>/dev/null; rm -rf "$T"' EXIT

mkdir -p "$T/atelier" "$T/tpl"
cp -r "$HERE/src" "$HERE/test" "$HERE/package.json" "$HERE/tsconfig.json" "$T/atelier/"
cp -r "$HERE/template/." "$T/tpl/"

(cd "$T/atelier" && npm install --no-audit --no-fund --loglevel=error >"$T/npm-atelier.log" 2>&1) || { echo '{"bilan":"non abouti","erreur":"npm atelier"}'; exit 2; }
(cd "$T/tpl" && npm install --no-audit --no-fund --loglevel=error >"$T/npm-tpl.log" 2>&1) || { echo '{"bilan":"non abouti","erreur":"npm gabarit"}'; exit 2; }

SECRET="secret-maitre-banc-$(date +%s)"
PROJET="p-banc"
CLE="$(cd "$T/atelier" && node --experimental-strip-types -e "import('./src/token.ts').then(m=>console.log(m.deriveProjectKey('$SECRET','$PROJET')))" 2>/dev/null | tail -1)"
[ -n "$CLE" ] || { echo '{"bilan":"non abouti","erreur":"derivation cle"}'; exit 2; }

export ATELIER_PROJECT_ID="$PROJET" ATELIER_KEY="$CLE" ATELIER_ROOT="$T/ws" ATELIER_TEMPLATE="$T/tpl" ATELIER_PORT=8080 ATELIER_IDLE_MIN=0
export ATELIER_DEV_ARGV="[\"$T/tpl/node_modules/.bin/next\",\"dev\",\"--hostname\",\"127.0.0.1\",\"--port\",\"3000\"]"
(cd "$T/atelier" && exec node --experimental-strip-types src/main.ts >"$T/demon.log" 2>&1) &
DEMON_PID=$!
sleep 3
ATELIER_URL=http://127.0.0.1:8080 ATELIER_PROJECT_ID="$PROJET" ATELIER_KEY="$CLE" APERCU_URL=http://127.0.0.1:3000 \
  node --experimental-strip-types "$T/atelier/test/e2e.ts"
RC=$?
DEV_PID=$(pgrep -f "next dev" | head -1)
echo "{\"etape\":\"journal demon\",\"ok\":true,\"detail\":$(tail -c 400 "$T/demon.log" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(s)))')}"
exit $RC
