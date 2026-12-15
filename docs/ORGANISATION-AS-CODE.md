# Organisation as code

Robert, 15/12/2026 : « le CLI ou des templates as code doivent nous permettre de configurer chaque organisation ou tenant […] ;
c'est censé être à peu près la même chose pour les autres apps ». Un fichier par client, rejouable, appliqué par
`builder-admin` (modèle : Academy, `academy-admin appliquer`).

## Le geste

```bash
builder-admin appliquer <client>/builder/organisation.yaml --a-blanc   # le plan, rien n'est écrit
builder-admin appliquer <client>/builder/organisation.yaml             # l'applique ; rejouable à volonté
```

Le fichier d'un vrai client vit dans **son dossier**, jamais dans ce dépôt (public) : il porte des adresses réelles.
Modèle commenté : `exemples/organisation.exemple.yaml`.

## Ce que le fichier décrit, et qui l'applique

| Clé | Effet | Par |
|---|---|---|
| `nom`, `responsable` | compte du responsable et organisation, créés ou retrouvés | Hub (`hub users:create --organisation`), seul à créer une identité |
| `tenant` | organisation déjà connue (sinon retrouvée par le responsable) | — |
| `apps` | apps cochées ; les autres que builder sont réglées au Hub (Builder n'est pas encore un module du document d'organisation du Hub : son espace est posé par la ligne `plan`) | Hub (`hub org regler --modules`) |
| `plan` | plan de l'espace Builder (défaut `provisionne_max` : compte provisionné par Veridian, tout ouvert) | Builder (`/api/tenants/provision`, `/api/tenants/update-plan`, HMAC du Hub) |
| `membres[]` (`email`, `role` member ou admin) | pré-inscrits ; ils entrent avec leur adresse prouvée et rejoignent l'organisation | Hub (`hub org importer`) |

Pas encore dans le fichier : les projets préremplis (un site créé d'un gabarit, une boutique reliée). Un projet naît
aujourd'hui d'un atelier créé par le navigateur ; le lot « projet créé côté serveur » l'ouvrira à `appliquer`.

## Rejouer

Chaque étape rend `fait`, `deja`, `a_faire` ou `a_creer` (à blanc), `a_verifier`, `sans_objet` ou `echec`. Un fichier faux (clé inconnue,
plan inconnu, adresse invalide) est refusé en entier AVANT le premier appel. Codes : 0 tout fait, 1 en partie ou refusé,
2 erreur. L'état d'un espace se relit à tout moment : `builder-admin espace:etat <tenant>`.
