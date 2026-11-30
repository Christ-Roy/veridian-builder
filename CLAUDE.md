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
- IA : jamais d'appel direct à un fournisseur. Relais du Hub `/api/ia/v1` (compatible OpenAI, JWT d'identité
  `iss veridian-builder`, `initiative: utilisateur`) ; seul point d'entrée : « Connecter Claude » (contrat Hub §5.24.2).
  Tout refus du relais s'affiche en clair (message du Hub, lien vers l'espace IA).
- Cible de Robert (30/11), LOT DE TÊTE dès que l'atelier tourne : « Connecter Claude » = le binaire Claude Code, non
  modifié, lancé à l'initiative de l'utilisateur DANS l'atelier `builder-projet` du projet, qui y édite les fichiers
  comme Onlook desktop en local. Reprendre son pont (`apps/studio/src/main/claude`, `agent-host/claude-connection.ts`,
  branche `main` d'Onlook, Apache-2.0). Cadre du Hub : abonnement seulement à l'initiative de l'utilisateur ; les
  conditions d'Anthropic sur l'abonnement claude.ai par un tiers restent un point juridique signalé.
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
| IA | relais du Hub allumé (`IA_RELAIS=actif`) ; question prouvée en prod le 30/11 (« 42 », compte réel propriétaire de son organisation) | « Connecter Claude » côté Hub ; un compte sans organisation reçoit « identité incomplète » |
| Français et marque | `fr` par défaut, « Veridian Builder » | — |
| Publication | tables, plans (freemium 3 projets, 1 site), sites servis sous `SITES_DOMAINE`, préfixes `p-`/`a-` réservés | bout en bout (exige l'atelier) |
| Bac à sable « atelier » | sur `main`, ÉTEINT (`ATELIER_ACTIF`) : démon `apps/atelier` (revue indépendante, 23 attaques), orchestrateur Task API, `deploy/builder-projet.nomad.hcl` (jamais lancé), image en CI ; CodeSandbox retiré | infra : namespace `builder`, ACL de l'identité de tâche, réseau `builder0` et son relais, runtime isolé, volume ; dispatch à prouver. Démon avant inconnus : contre-pression PTY/WS, jeton hors URL, `/health`, écrasement sans nonce |
| Claude Code dans l'atelier | rien | EN TÊTE dès que l'atelier tourne : pont d'Onlook desktop porté dans le conteneur |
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

Actionable rules for repo agents—keep diffs minimal, safe, token‑efficient.

### Purpose & Scope

- Audience: automated coding agents working within this repository.
- Goal: small, correct diffs aligned with the project’s architecture.
- Non-goals: editing generated artifacts, lockfiles, or `node_modules`.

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
- Respect type safety and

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

### Context Discipline (for Agents)

- Search narrowly with ripgrep; open only files you need.
- Read small sections; avoid `node_modules`, `.next`, large assets.
- Propose minimal diffs aligned with existing conventions; avoid wide refactors.

### Notes

- Unit tests can be run with `bun test`
- Run type checking with `bun run typecheck`
- Apply database updates to local dev with `bun run db:push`
- Refrain from running the dev server
- `db:gen` : nous sommes le mainteneur depuis le fork, les migrations Drizzle se génèrent ici.
- DO NOT use any type unless necessary
