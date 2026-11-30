# Veridian Builder

Éditeur visuel de sites web assisté par IA. Vous dessinez sur un canevas, vous voyez
l'aperçu en direct, vous modifiez le texte et le style directement dans la page, et
vous demandez à l'IA de transformer un élément précis. Chaque changement est réécrit
dans le code source du projet (Next.js + Tailwind CSS), que vous gardez.

L'interface est en français par défaut.

## Origine

Veridian Builder est un fork d'Onlook (version 1), publié sous licence Apache-2.0.
Le projet amont n'est plus maintenu : ce dépôt poursuit son développement de façon
indépendante. « Onlook » est un nom de marque de ses auteurs, sur lequel la licence
Apache-2.0 n'accorde aucun droit : ce fork est distinct et n'est ni affilié ni
approuvé par eux. Les paquets internes `@onlook/*` gardent leur nom pour ne pas
casser le code.

## Pile technique

- Application : Next.js (App Router), React, Tailwind CSS
- API : tRPC et Zod
- Base de données : PostgreSQL avec Drizzle
- État de l'éditeur : MobX
- Internationalisation : next-intl (`apps/web/client/messages`, français et anglais)
- Monorepo géré avec Bun

## Démarrage

Prérequis : [Bun](https://bun.sh) et une base PostgreSQL.

```bash
bun install
bun run dev           # serveur de développement
bun run typecheck     # vérification des types
bun test              # tests
bun run build         # build de production
bun run db:push       # applique le schéma à la base locale
```

La configuration passe par des variables d'environnement, validées au démarrage dans
`apps/web/client/src/env.ts`.

## Structure

- `apps/web/client` : l'application web (pages, API tRPC, éditeur)
- `packages/*` : bibliothèques partagées (interface, base de données, constantes, etc.)

## Traductions

Les textes visibles vivent dans `apps/web/client/messages/fr.json` (langue par défaut)
et `en.json`. Un test (`bun test`) échoue si une clé existe dans l'un et pas dans
l'autre.

## Licence

Apache-2.0, voir [LICENSE.md](LICENSE.md).
