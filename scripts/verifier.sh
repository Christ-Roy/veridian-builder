#!/bin/sh
# Garde-fou avant push : install figée, typecheck, lint, tests. Rend le code de la 1re étape qui échoue.
# Sur le bastion, lancé par lourd-si-bastion (voir .husky/pre-push), sans bun local : on passe par npx.
set -eu
if command -v bun >/dev/null 2>&1 && [ "$(bun --version)" = "1.3.1" ]; then
    BUN="bun"
else
    BUN="npx -y bun@1.3.1"
fi
# Comme la CI (env SKIP_ENV_VALIDATION au niveau du workflow) : les tests qui importent un routeur chargent env.ts sans
# les secrets de la prod (16/12 : creation.test.ts rouge au pre-push seulement, « Invalid environment variables »).
export SKIP_ENV_VALIDATION=1
echo "[verifier] install figée"
$BUN install --frozen-lockfile --ignore-scripts
echo "[verifier] typecheck"
$BUN run typecheck
echo "[verifier] lint"
$BUN run lint
echo "[verifier] tests"
$BUN run test
# Référence d'API (Robert, 15/12) : chaque route et procédure a sa commande dans builder-admin ou builder (ou une
# exemption motivée), aucune fuite admin vers le client, docs/API.md à jour ; puis le garde vu rouge sur ses sabotages.
echo "[verifier] référence d'API et CLI"
python3 scripts/ci/api-reference.py
python3 scripts/ci/test_api_reference.py
echo "[verifier] OK"
