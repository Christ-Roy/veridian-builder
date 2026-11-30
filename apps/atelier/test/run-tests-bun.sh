#!/bin/sh
# Runner des tests du démon, installation par bun (convention du dépôt). Lancé par lourd ; tout reste dans un dossier
# temporaire retiré en fin de commande. Les suites tournent sous node (node:test, node-pty) ; bun ne sert qu'à installer.
# Sortie (code seul, lourd ne rapatrie pas la sortie) : 0 = tout vert ; N = N échecs ; 60 = bun install en échec ;
# 61 = bilan absent (crash) ; 62 = copie impossible.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d /tmp/atelier-bun.XXXXXX)" || exit 62
trap 'rm -rf "$T"' EXIT

mkdir -p "$T/atelier" || exit 62
cp -r "$HERE/src" "$HERE/test" "$HERE/package.json" "$HERE/tsconfig.json" "$T/atelier/" || exit 62
cd "$T/atelier" || exit 62

npx -y bun@1.3.1 install >"$T/bun.log" 2>&1 || exit 60

if [ -n "${1:-}" ]; then
  : > "$T/unit.out"; echo "# fail 0" >> "$T/unit.out"
else
  node --experimental-strip-types --test test/unit.test.ts >"$T/unit.out" 2>&1
fi
if [ -n "${1:-}" ]; then
  node --experimental-strip-types --test --test-name-pattern="$1" test/securite.test.ts >"$T/securite.out" 2>&1
else
  node --experimental-strip-types --test test/securite.test.ts >"$T/securite.out" 2>&1
fi

if [ -n "${1:-}" ]; then
  : > "$T/attaques.out"; echo "# fail 0" >> "$T/attaques.out"
else
  node --experimental-strip-types --test test/attaques.test.ts >"$T/attaques.out" 2>&1
fi

FAIL_U=$(grep -E '^# fail ' "$T/unit.out" | awk '{print $3}')
FAIL_S=$(grep -E '^# fail ' "$T/securite.out" | awk '{print $3}')
FAIL_A=$(grep -E '^# fail ' "$T/attaques.out" | awk '{print $3}')
# Les sorties sont supprimées avec le dossier : on les imprime sur stderr pour qu'elles reviennent avec le job.
{
    echo "--- unit ($FAIL_U échec) ---"
    grep -E '^not ok|^# |Error|error:|expected|actual' "$T/unit.out" | head -80
    echo "--- securite ($FAIL_S échec) ---"
    grep -E '^not ok|^# |Error|error:|expected|actual|code:' "$T/securite.out" | head -120
    echo "--- attaques ($FAIL_A échec) ---"
    grep -E '^not ok|^# |Error|error:|expected|actual|code:' "$T/attaques.out" | head -160
} >&2
[ -n "$FAIL_U" ] && [ -n "$FAIL_S" ] && [ -n "$FAIL_A" ] || exit 61
TOTAL=$((FAIL_U * 10 + FAIL_S + FAIL_A))
[ "$TOTAL" -gt 200 ] && TOTAL=200
exit "$TOTAL"
