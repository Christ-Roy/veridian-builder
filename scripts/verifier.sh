#!/bin/sh
# Garde-fou avant push : install figée, typecheck, lint, tests. Rend le code de la 1re étape qui échoue.
# Sur le bastion, lancé par lourd-si-bastion (voir .husky/pre-push), sans bun local : on passe par npx.
set -eu
if command -v bun >/dev/null 2>&1 && [ "$(bun --version)" = "1.3.1" ]; then
    BUN="bun"
else
    BUN="npx -y bun@1.3.1"
fi
echo "[verifier] install figée"
$BUN install --frozen-lockfile --ignore-scripts
echo "[verifier] typecheck"
$BUN run typecheck
echo "[verifier] lint"
$BUN run lint
echo "[verifier] tests"
$BUN run test
echo "[verifier] OK"
