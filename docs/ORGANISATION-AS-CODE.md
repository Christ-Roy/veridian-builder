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
| `nom`, `responsable` | compte du responsable et organisation, créés ou retrouvés (son identifiant Hub sert à la copie locale) | Hub (`hub users:create --organisation`), seul à créer une identité |
| `tenant` | organisation déjà connue (sinon retrouvée par le responsable) | — |
| `apps` | apps cochées pour l'organisation, Builder compris (défaut `[builder]`) ; réglées au Hub APRÈS l'espace Builder, le Hub émet alors son document à chaque app (Builder : `/api/hub/organisations/sync`, relu « applique ») | Hub (`hub org regler --modules`) |
| `plan` | plan de l'espace Builder (défaut `provisionne_max` : compte provisionné par Veridian, tout ouvert) | Builder (`/api/tenants/provision`, `/api/tenants/update-plan`, HMAC du Hub) |
| `membres[]` (`email`, `role` member ou admin) | pré-inscrits ; ils entrent avec leur adresse prouvée et rejoignent l'organisation | Hub (`hub org importer`) |

| `projets[]` (`nom`, `description`) | projets vierges du responsable, dans cet espace ; l'atelier démarre à la première ouverture | Builder (`POST /api/tenants/:id/projets`, même fonction que l'écran) |

Un projet se crée pour le responsable : Builder doit le connaître. `appliquer` passe son identifiant Hub au provisionnement,
ce qui pose sa copie locale ; sans elle (espace créé ailleurs, responsable jamais entré), le projet reste `en_attente`.
Pas encore dans le fichier : une boutique reliée (sa clé privée ne passe que par l'écran) et un gabarit de contenu.

## Rejouer

Chaque étape rend `fait`, `deja`, `a_faire` ou `a_creer` (à blanc), `a_verifier`, `sans_objet`, `en_attente` ou `echec`. Un fichier faux (clé inconnue,
plan inconnu, adresse invalide) est refusé en entier AVANT le premier appel. Codes : 0 tout fait, 1 en partie ou refusé,
2 erreur. L'état d'un espace se relit à tout moment : `builder-admin espace:etat <tenant>`.
