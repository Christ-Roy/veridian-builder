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
- Aucun SaaS tiers : ni Supabase, Stripe, PostHog, Gleap, RB2B, n8n, Firecrawl, Exa, Morph/Relace, Langfuse, Resend,
  Freestyle, CodeSandbox, OpenRouter.

## État au 30/11/2026 : en cours (lots en parallèle, chacun sur sa branche, fusionnés un à un sur `main`)

Rien n'est encore exposé : le job `builder` n'est pas déployé, aucun bac à sable ne tourne. Une pause annoncée
puis annulée le 30/11 a laissé une copie de chaque lot sur `sauvegarde/<lot>` : à supprimer dès que le lot est fusionné.

| Lot | Où | État | Reste |
|---|---|---|---|
| Socle : dépendances | `main` (`210b91d7`, CI verte) | Next 16.4.6 (hors plage des RCE), React 19.3.1, drizzle 0.45.4, tRPC 11.32, next-intl 4.16, ai 5.0.294 ; audit 17 critiques → 5 (outils de dev) | rien |
| Socle : outillage | `sauvegarde/socle` | CI (verify, build, image GHCR sur `main`), Husky pre-push, Dockerfile standalone non root, script de test racine réparé | seuil de lint (14 213 problèmes hérités : base figée), audit prod niveau high rc 1, build Next à prouver, job de déploiement CI (verbe `veridian-ci-deploy builder` déjà installé) |
| Identité, base, stockage | `sauvegarde/identite` | OIDC (openid-client), sessions en base, back-channel, retrait de Supabase, table `fichiers`, `/api/tenants/{provision,update-plan}` HMAC v2, `/api/health`, migrations, `migrer.mjs` | JAMAIS compilé : typecheck, tests, `DELETE /api/tenants/:id` |
| Bac à sable « atelier » | `sauvegarde/atelier` | démon maison `apps/atelier` (envd écarté : il exige root), `AtelierProvider`, image `builder-atelier` et sa CI | tests de sécurité à lire, banc de bout en bout, CodeSandbox à remplacer dans les routeurs, revue de sécurité par un agent qui ne l'a pas écrit, clé du démon à dériver par HMAC (aujourd'hui sha256 concaténé) |
| IA et retrait des SaaS | `sauvegarde/ia-saas` | client du relais du Hub, JWT d'identité, faux relais de test, garde-fou d'imports | tests non lus ; le Hub ne sert pas encore Builder |
| Français et marque | `sauvegarde/francais` | `fr.json` 1 000 clés (égalité avec `en.json` mesurée), `fr` par défaut, marque « Veridian Builder », README | typecheck jamais abouti ; régénérer ou retirer `messages/en.d.json.ts` |
| Publication, Medusa | rien | rien | build dans l'atelier, sites servis par Builder ; prix et produits édités inline écrits dans Medusa |

Fusion : partir de `main`, fusionner une branche `sauvegarde/*` à la fois (ordre : socle, identité, ia-saas, français,
atelier), prouver chacune (typecheck, tests vus échouer, CI verte), puis supprimer la branche.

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
- **Hub** : accepter `veridian-builder` dans le relais IA, déclarer l'app `builder` (Connecter Claude, plans).
  Secrets propres à Builder déjà posés côté Builder et nommés au Hub.
- **Ouverture à des inconnus** : seulement après runtime isolé, domaine dédié et revue de sécurité du démon verte.

## Règles du dépôt

- Calcul (install, typecheck, tests, build) hors du bastion : `lourd` ; une image de prod se construit en CI.
- Commit et push sur `main`, la branche qui déploie ; Husky (typecheck, lint, tests) doit échouer quand ça casse.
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

### Auth & Supabase

- Server-side client: `apps/web/client/src/utils/supabase/server.ts` (uses Next
  headers/cookies). Use in server components, actions, and routes.
- Browser client: `apps/web/client/src/utils/supabase/client/index.ts` for
  client components.
- Never pass server-only clients into client code.

### Env & Config

- Define/validate env vars in `apps/web/client/src/env.ts` via
  `@t3-oss/env-nextjs`.
- Expose browser vars with `NEXT_PUBLIC_*` and declare in the `client` schema.
- Prefer `env` from `@/env`. In server-only helpers (e.g., base URL in
  `src/trpc/helpers.ts`), read `process.env` only for deployment vars like
  `VERCEL_URL`/`PORT`. Never use `process.env` in client code; in shared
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
