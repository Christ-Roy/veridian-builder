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

## État au 30/11/2026 : en ligne, parcours de base

`builder.app.veridian.site` tourne (job Nomad `builder`, `deploy/builder.nomad.hcl`, migrations en prestart) et se
déploie seul à chaque push sur `main` (CI : vérification, build, image GHCR, verbe `veridian-ci-deploy builder`).
Preuve navigateur : `PARCOURS_IA=1 scripts/parcours/parcours-prod.sh <etiquette>` (compte d'essai du coffre, captures
dans `captures/`, clé IA gratuite branchée par le Hub puis retirée, projet créé supprimé en fin de passage).

| Lot | État | Reste |
|---|---|---|
| Socle | Next 16.4.6, React 19.3, CI verte, Husky pre-push, lint à base figée par paquet, audit critique (avis des outils de dev ignorés par id, garde de version de Next) | surcharges et failles high de `sauvegarde/correctif-audit` et `sauvegarde/socle` |
| Identité | OIDC du Hub, sessions en base, back-channel, routes tenants HMAC v2 seule (v1 refusée), `/api/health` | — |
| IA | relais du Hub allumé ; clé d'API prouvée ; abonnement Claude servi par le Hub (outils de l'app exécutés dans le navigateur) ; édition par le chat prouvée sur l'aperçu réel | essai d'édition de Robert sur son abonnement |
| Français et marque | `fr` par défaut, « Veridian Builder » | — |
| Publication | tables, plans (freemium 3 projets, 1 site), sites servis sous `SITES_DOMAINE`, préfixes `p-`/`a-` réservés | bout en bout (exige l'atelier) |
| Bac à sable « atelier » | ALLUMÉ derrière la porte (`provisionne_max` ou Variable `nomad/jobs/builder/app/builder`) ; prouvé le 30/11 : gVisor, pont builder0, relais npm et Hub seuls, éditeur utilisable sur l'aperçu réel (atelier-11 : CORS du démon, attente du démon prêt), arrêt sur inactivité, purge du dossier à la suppression (arrêt par le démon puis `builder-purge`), git et `.gitignore` du projet, commandes composées par `sh -c` | avant inconnus : plafond disque, revue du démon (contre-pression PTY/WS, jeton hors URL, écrasement sans nonce) |
| MCP d'app (`/api/mcp`) et tours | inscrit au Hub (ES256, jeton ≤ 300 s, `tenant_id` exigé) ; lecture et écriture prouvées par le Hub sur l'abonnement de Robert, dans l'atelier de la branche par défaut (`rattachement.ts`), atelier éteint réveillé (85 s) ; un tour par message, fermé quand la réponse n'attend plus d'outil, commit de fin avant fermeture, récapitulatif et « Annuler ce tour » prouvés en prod (edition-15 : aperçu réel revenu) | — |
| Medusa | rien | prix et produits édités inline écrits dans Medusa |

## Décisions et dépendances en attente

- **Domaine d'aperçu et des sites publiés : TRANCHÉ par Robert le 30/11, en connaissance de cause** :
  `agence-veridian.fr` : aperçus `p-<projet>` et `a-<projet>.agence-veridian.fr`, sites `<slug>.agence-veridian.fr` (préfixes
  `p-` et `a-` interdits aux slugs). Un seul niveau : le certificat gratuit de Cloudflare ne couvre pas un second niveau.
  Risque assumé : ce domaine envoie la prospection, une page malveillante publiée peut faire lister tout le domaine.
  Jamais sous `.veridian.site` (cookie du Hub, contrat §6bis.2). En variable : `APERCU_DOMAINE`, `SITES_DOMAINE`.
  Certificats wildcard et route : session infra. Traefik retire Cookie et Set-Cookie sur l'aperçu.
- **Runtime isolé** (Kata ou gVisor) : fenêtre annoncée par la session infra (redémarrage du démon Docker du nœud).
- **Réseau des bacs à sable** : pont dédié en préparation par l'infra (sortie : registre npm et Hub seulement) ;
  namespace `builder`, ports 8080 (démon) et 3000 (aperçu) transmis.
- **Atelier en prod** (parente, 30/11) : aucun job `builder-projet`, même pour nous, avant le pont `builder0` et son
  relais ; ensuite `runc` pour les comptes provisionnés seulement.
- **Ouverture à des inconnus** : seulement après runtime isolé et les points ouverts de la revue du démon.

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

- Create store instances with `useState(() => new Store())` for stability across
  renders.
- Keep active store in `useRef`; clean up async with
  `setTimeout(() => storeRef.current?.clear(), 0)` to avoid route-change races.
- Avoid `useMemo` for store instances; React may drop memoized values leading to
  data loss.
- Avoid putting the store instance in effect deps if it loops; split concerns
  (e.g., project vs branch).
- `observer` components are client-only. Place one client boundary at the
  feature entry; child observers need not include `use client` (e.g.,
  `apps/web/client/src/app/project/[id]/_components/main.tsx`).
- Example store: `apps/web/client/src/components/store/editor/engine.ts:1` (uses
  `makeAutoObservable`).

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

- Missing `use client` where needed (events/browser APIs) causes unbound events;
  a single boundary at the feature root is sufficient.
- New tRPC routers not exported in `src/server/api/root.ts` (endpoints
  unreachable).
- Env vars not typed/exposed in `src/env.ts` cause runtime/edge failures. Prefer
  `env`; avoid new `process.env` reads in client code.
- Importing server-only code into client components (bundling/runtime errors).
  Note: `path` is already used in specific client code-editor modules; avoid
  expanding Node API usage beyond those areas.
- Bypassing i18n by hardcoding strings instead of using message files/hooks.
- Avoid `useMemo` to create MobX stores (risk of lost references); avoid
  synchronous cleanup on route change (race conditions).

### Notes

- Unit tests can be run with `bun test`
- Run type checking with `bun run typecheck`
- Apply database updates to local dev with `bun run db:push`
- Refrain from running the dev server
- `db:gen` : nous sommes le mainteneur depuis le fork, les migrations Drizzle se génèrent ici.
- DO NOT use any type unless necessary
