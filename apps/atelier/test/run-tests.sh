#!/bin/sh
# Lance les tests du démon dans un dossier temporaire retiré en fin de commande (lourd : rien ne reste sur le nœud).
# Sortie : code 0 = toutes les suites vertes ; 1 = au moins une suite rouge ; 2 = installation impossible.
# lourd ne rapatrie pas la sortie du job : le code de sortie est le seul canal de résultat.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d /tmp/atelier-tests.XXXXXX)"
trap 'rm -rf "$T"' EXIT

mkdir -p "$T/atelier"
cp -r "$HERE/src" "$HERE/test" "$HERE/package.json" "$HERE/tsconfig.json" "$T/atelier/"
cd "$T/atelier" || exit 2
npm install --no-audit --no-fund --loglevel=error >"$T/npm.log" 2>&1 || exit 2

node --experimental-strip-types --test test/unit.test.ts >"$T/unit.out" 2>&1
RU=$?
node --experimental-strip-types --test test/securite.test.ts >"$T/securite.out" 2>&1
RS=$?
# Un rouge dans l'une ou l'autre suite donne 1
if [ "$RU" -ne 0 ] || [ "$RS" -ne 0 ]; then exit 1; fi
exit 0
