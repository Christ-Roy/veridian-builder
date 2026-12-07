# Veridian Builder

Éditeur web visuel + IA de sites Next.js/Tailwind de la plateforme Veridian. Fork de la branche `v1` d'Onlook
(Apache-2.0, `LICENSE.md` conservé), créé le 30/11/2026 ; l'amont (`upstream`) est arrêté, on ne le suit plus.
Prod visée : `https://builder.app.veridian.site`. Dépôt PUBLIC : aucun secret, aucune adresse ni nom d'hôte interne,
aucun détail de pare-feu (tout cela vit dans le dépôt d'infra privé et dans la Variable Nomad `nomad/jobs/builder`).

## Décisions de Robert (29-30/11)

- Garder l'UI et le paradigme d'Onlook (canevas, aperçu en direct, édition inline du code, chat IA ciblé) ; ne changer
  que ce qui empêche de tourner chez nous ou de se brancher à la plateforme. Un seul mode : édition inline ; une page
  se crée par l'IA ou en dupliquant une page existante. Prix, stock et commandes restent dans Medusa.
- Identité : un seul bouton « Se connecter » vers l'OIDC du Hub (client `builder-KtdmixWBuWpE`, back-channel inscrit).
  Aucun mot de passe, Google ou code local. Plans lus au Hub : `provisionne_max` (tout illimité) ou freemium tout ouvert.
- IA : jamais d'appel direct à un fournisseur. Relais du Hub `/api/ia/v1` (compatible OpenAI, JWT `iss veridian-builder`).
  Tout refus s'affiche en clair ; jamais de message qui refuse l'abonnement ou réclame une clé à qui a l'abonnement.
- Abonnement Claude (Robert, 30/11 : « passer par le harnais […] à l'initiative de l'user et jamais en automation ») :
  seulement à travers le binaire Claude Code non modifié, jamais l'API avec ses identifiants ni un SDK. Le CLI tourne
  dans l'atelier du Hub de l'espace (le jeton du client n'en sort jamais, `MON-IA.md`) ; Builder lui sert un MCP d'app
  (fichiers du projet dans `builder-projet`, écriture approuvée par l'utilisateur ; voie tranchée par le Hub le 30/11).
  Un tour naît d'une action de l'utilisateur (message, clic) ; une tâche à étapes ainsi lancée, le harnais la mène.
  Interdits : relance automatique, tâche de fond, planification, réessai côté app, tour sans action. Chaque `initModel`
  déclare `initiative` (« utilisateur » au seul tour de chat ; titre, nom, suggestions, réparation : « automatique »,
  refusé par le Hub en abonnement) et `maxRetries: 0` partout ; garde `packages/ai/test/ia-hub/initiative.test.ts`.
- Aucun SaaS tiers : ni Supabase, Stripe, PostHog, Gleap, RB2B, n8n, Firecrawl, Exa, Morph/Relace, Langfuse, Resend,
  Freestyle, CodeSandbox, OpenRouter.

## État au 07/12/2026 : en ligne, parcours de base

`builder.app.veridian.site` tourne (job Nomad `builder`, `deploy/builder.nomad.hcl`, migrations en prestart) et se
déploie seul à chaque push sur `main` (CI : vérification, build, image GHCR, verbe `veridian-ci-deploy builder`).
Preuve navigateur : `PARCOURS_IA=1` (ou `PARCOURS_INLINE=1`) `scripts/parcours/parcours-prod.sh <etiquette>` (compte d'essai du coffre, captures
dans `captures/`, clé IA gratuite branchée par le Hub puis retirée, projet créé supprimé en fin de passage).

| Lot | État | Reste |
|---|---|---|
| Socle | Next 16.4.6, React 19.3, CI verte, Husky pre-push, lint à base figée par paquet, audit critique (avis des outils de dev ignorés par id, garde de version de Next) | surcharges et failles high de `sauvegarde/correctif-audit` et `sauvegarde/socle` |
| Identité | OIDC du Hub, sessions en base, back-channel, routes tenants HMAC v2 seule (v1 refusée), `/api/health` | — |
| IA | relais du Hub allumé ; clé d'API prouvée ; abonnement Claude servi par le Hub (outils de l'app exécutés dans le navigateur) ; édition par le chat prouvée sur l'aperçu réel | essai d'édition de Robert sur son abonnement |
| Français et marque | `fr` par défaut, « Veridian Builder » | — |
| Publication | tables, plans (freemium 3 projets, 1 site), sites servis sous `SITES_DOMAINE`, préfixes `p-`/`a-` réservés | bout en bout (exige l'atelier) |
| Bac à sable « atelier » | ALLUMÉ derrière la porte (`provisionne_max` ou Variable `nomad/jobs/builder/app/builder`) ; prouvé le 30/11 : gVisor, pont builder0, relais npm et Hub seuls, aperçu réel, arrêt sur inactivité, purge à la suppression (démon puis `builder-purge`), git du projet ; `oom_score_adj = 1000`, réservation 768 Mo (mesure infra : ≈ 750 Mo au repos, pic 1 141) | avant inconnus : plafond disque, revue du démon (contre-pression PTY/WS, jeton hors URL, écrasement sans nonce) |
| Édition sur place | double-clic : texte édité dans l'aperçu (ProseMirror, police du site, un envoi à la fois), image remplacée par choix de fichier (taille et alt gardés) ; jamais le code (garde `test/frame/double-clic.test.ts`) ; prouvé le 07/12 (inline-apres5) | la sélection saute sur la page après le remplacement d'image |
| MCP d'app (`/api/mcp`) et tours | inscrit au Hub (ES256, jeton ≤ 300 s, `tenant_id` exigé) ; lecture et écriture prouvées par le Hub sur l'abonnement de Robert, dans l'atelier de la branche par défaut (`rattachement.ts`), atelier éteint réveillé (85 s) ; un tour par message, fermé quand la réponse n'attend plus d'outil, commit de fin avant fermeture, récapitulatif et « Annuler ce tour » prouvés en prod (edition-15 : aperçu réel revenu) | — |

## Décisions et dépendances en attente

- **Domaine d'aperçu et des sites publiés : TRANCHÉ par Robert le 30/11, en connaissance de cause** :
  `agence-veridian.fr` : aperçus `p-<projet>` et `a-<projet>.agence-veridian.fr`, sites `<slug>.agence-veridian.fr` (préfixes
  `p-` et `a-` interdits aux slugs). Un seul niveau : le certificat gratuit de Cloudflare ne couvre pas un second niveau.
  Risque assumé : ce domaine envoie la prospection, une page malveillante publiée peut faire lister tout le domaine.
  Jamais sous `.veridian.site` (cookie du Hub, contrat §6bis.2). En variable : `APERCU_DOMAINE`, `SITES_DOMAINE`.
  Certificats wildcard et route : session infra. Traefik retire Cookie et Set-Cookie sur l'aperçu.
- **Ouverture à des inconnus** : gVisor et le pont `builder0` sont en place ; restent le plafond disque et la revue du démon.
- **Commerce (Robert, 30/11)** : Medusa disparaît à terme. Commerce = Cloudflare Worker + PostgreSQL, Redis Cloudflare
  plus tard ; Builder en est l'interface (prix, produits, stock édités depuis l'éditeur).

## Prochains lots (go de Robert, mis en pause par la parente le 30/11 : POC validé, quota serré)

1. **Droits par plan lus au Hub** : code prêt sur `sauvegarde/droits-par-plan` (128 tests verts, typecheck vert, jamais
   déployé). Grille freemium / pro / business / provisionne_max : atelier, ateliers allumés en même temps (1, 2, 5,
   illimité), projets, sites, intégrations GitHub et MCP ; `ATELIER_COMPTES_AUTORISES` retiré. Reste : fusion, parcours.
2. **Deux instances de `builder`** (count = 2) : déplacer en base les `approbations` du MCP (mémoire, `route.ts`),
   dispatch d'atelier idempotent (`IdempotencyToken` Nomad, le verrou par projet est en mémoire). Migrations : verrou
   consultatif déjà là ; débit MCP par instance (acceptable).
3. **GitHub aller-retour** : pousser une branche et ouvrir une PR depuis l'atelier (git présent), notre GitHub App
   (clé privée au coffre et en Variable, jamais ici). Cible : ASD édite son site sur son dépôt, sa CI déploie. Rien
   sur ASD sans ordre de Robert.

## Règles du dépôt

- Calcul (install, typecheck, tests, build) hors du bastion : `lourd` ; une image de prod se construit en CI.
- Commit et push sur `main`, la branche qui déploie ; Husky (gardes, typecheck, lint à base figée, tests) doit échouer
  quand ça casse. Sur un clone neuf sans bun : `npx husky` une fois (sinon aucun pre-push ne tourne, vu le 30/11).
- Fin : parcours réel en prod prouvé par captures (connexion par le Hub, site créé par l'IA, texte et couleur
  modifiés inline, publication, page servie).

## Guide technique hérité d'Onlook (toujours valable)

### Repo Map

- Monorepo managed by Bun workspaces (see root `package.json`).
- App: `apps/web/client` (Next.js App Router + TailwindCSS).
- API routes: `apps/web/client/src/server/api/routers/*`, aggregated in
  `apps/web/client/src/server/api/root.ts`.
- Shared utilities: `packages/*` (e.g., `packages/utility`).

### Stack & Runtimes

- UI: Next.js App Router, TailwindCSS.
- API: tRPC + Zod (`apps/web/client/src/server/api/*`).
- Package manager: Bun only — use Bun for all installs and scripts; do not use
  npm, yarn, or pnpm.

### Agent Priorities

- Correctness first: minimal scope and targeted edits.
- Respect client/server boundaries in App Router.
- Prefer local patterns and existing abstractions; avoid one-off frameworks.
- Do not modify build outputs, generated files, or lockfiles.
- Use Bun for all scripts; do not introduce npm/yarn.
- Avoid running the local dev server in automation contexts.

### Next.js App Router

- Default to Server Components. Add `use client` when using events,
  state/effects, browser APIs, or client-only libs.
- App structure: `apps/web/client/src/app/**` (`page.tsx`, `layout.tsx`,
  `route.ts`).
- Client providers live behind a client boundary (e.g.,
  `apps/web/client/src/trpc/react.tsx`).
- Example roots: `apps/web/client/src/app/layout.tsx` (RSC shell, providers
  wired, scripts gated by env).
- Components using `mobx-react-lite`'s `observer` must be client components
  (include `use client`).

### tRPC API

- Routers live in `apps/web/client/src/server/api/routers/**` and must be
  exported from `apps/web/client/src/server/api/root.ts`.
- Use `publicProcedure`/`protectedProcedure` from
  `apps/web/client/src/server/api/trpc.ts`; validate inputs with Zod.
- Serialization handled by SuperJSON; return plain objects/arrays.
- Client usage via `apps/web/client/src/trpc/react.tsx` (React Query + tRPC
  links).

### Auth

- Session de l'app (cookie + table `sessions`) alimentée par l'OIDC du Hub : `apps/web/client/src/lib/auth/`.

### Env & Config

- Define/validate env vars in `apps/web/client/src/env.ts` via
  `@t3-oss/env-nextjs`.
- Expose browser vars with `NEXT_PUBLIC_*` and declare in the `client` schema.
- Prefer `env` from `@/env`. Never use `process.env` in client code; in shared
  modules, guard with `typeof window === 'undefined'`.
- Import `./src/env` in `apps/web/client/next.config.ts` to enforce validation.

### Imports & Paths

- Use path aliases: `@/*` and `~/*` map to `apps/web/client/src/*` (see
  `apps/web/client/tsconfig.json`).
- Do not import server-only modules into client components. Limited exception:
  editor modules that already use `path`; reuse only there. Never import
  `process` in client code.
- Split code by environment if needed (server file vs client file).

### MobX + React Stores

- Stores via `useState(() => new Store())`, never `useMemo`; active store in `useRef`, async cleanup with
  `setTimeout(() => storeRef.current?.clear(), 0)`. One `use client` boundary at the feature entry (`_components/main.tsx`);
  example store: `components/store/editor/engine.ts`.

### Styling & UI

- TailwindCSS-first styling; global styles are already imported in
  `apps/web/client/src/app/layout.tsx`.
- Prefer existing UI components from `@onlook/ui` and local patterns.
- Preserve dark theme defaults via `ThemeProvider` usage in layout.

### Internationalization

- `next-intl` is configured; provider lives in
  `apps/web/client/src/app/layout.tsx`.
- Strings live in `apps/web/client/messages/*`. Add/modify keys there; avoid
  hardcoded user-facing text.
- Keep keys stable; prefer additions over breaking renames.

### Common Pitfalls

- Missing `use client`; routers not exported in `root.ts`; env vars not declared in `src/env.ts`; server-only code in
  client components; hardcoded user-facing strings; `useMemo` for MobX stores.

### Notes

- Unit tests can be run with `bun test`
- Run type checking with `bun run typecheck`
- Apply database updates to local dev with `bun run db:push`
- Refrain from running the dev server
- `db:gen` : nous sommes le mainteneur depuis le fork, les migrations Drizzle se génèrent ici.
- DO NOT use any type unless necessary
