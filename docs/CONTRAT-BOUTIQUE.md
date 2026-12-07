# Contrat commun d'une boutique Veridian (Builder = CMS et back-office)

Écrit le 07/12/2026, avant le code, pour que la boutique et Builder s'écrivent en parallèle sans se contredire.
Ce document fait autorité : si une boutique ou Builder s'en écarte, c'est un défaut, pas une interprétation.

## Pourquoi un contrat

Builder devient l'interface des boutiques (catalogue, commandes, clients) à la place de Medusa et du CMS Payload
(décision de Robert, 30/11 et 07/12). Il ne parle **jamais** à une base : il parle à l'**API de la boutique**. Un
seul connecteur sert alors toutes les boutiques, quel que soit leur moteur :

| Moteur | Qui sert le contrat |
|---|---|
| PostgreSQL mutualisé (boutiques edge, le défaut) | la passerelle mutualisée (`e-commerce-template/infra/passerelle`) |
| Cloudflare D1 (clients prioritaires) | le Worker de la boutique, mêmes routes, mêmes corps |

Une boutique qui ne suit pas ce contrat n'est pas éditable dans Builder. C'est ce qui rend le standard imposable.

## Identité et droits

| | Clé publique du site | Clé privée du site |
|---|---|---|
| Où elle vit | dans le bundle du site, visible de tous | côté serveur seulement (Builder la garde chiffrée) |
| Ce qu'elle ouvre | la lecture du catalogue **publié** | la gestion (lecture complète, écritures) |
| En-tête | `x-site-cle` | `x-site-cle` |

- Une clé résout **une** boutique : c'est le jeton limité à la boutique. Une clé inconnue ne lit rien et ne dit
  pas pourquoi (401 `cle_inconnue`).
- Toute écriture de gestion porte `x-acteur` : l'identifiant Hub (`hub_user_id`) de la personne, suivi de son
  adresse (`<hub_user_id> <email>`). La boutique le grave dans le journal ; elle ne s'en sert pas comme autorité.
- Côté Builder, la clé privée n'est servie qu'à un utilisateur connecté par le Hub (OIDC) et propriétaire du
  projet relié à la boutique. Elle ne passe jamais dans le navigateur.
- Évolution prévue : un jeton court signé par le Hub (`aud` = la boutique, `site` = son identifiant) remplacera la
  clé privée dans Builder, sans changer les routes.

## Le produit

| Champ | Type | Règle |
|---|---|---|
| `id` | texte | stable, jamais régénéré (un panier le référence) ; posé par la boutique à la création (`prd_…`), refusé dans le corps |
| `slug` | texte ou null | `^[a-z0-9]+(-[a-z0-9]+)*$`, 1 à 80, unique dans la boutique, obligatoire à la création ; modifiable (l'`id` reste). `null` seulement pour un produit ancien venu d'un CMS sans adresse : listé en gestion, jamais publié |
| `nom` | texte | 1 à 200 |
| `description` | texte | 0 à 5 000, texte brut (pas de HTML) |
| `prix_cents` | entier | ≥ 0, en centimes, **jamais** un flottant ni un texte libre |
| `devise` | texte | ISO 4217 en minuscules (`eur`) |
| `vendable` | booléen | faux par défaut : un produit s'affiche sans être achetable tant que personne n'a coché |
| `image_url` | texte ou null | `https://…` ou chemin du site commençant par `/` ; jamais `javascript:` ni `data:` |
| `statut` | texte | `brouillon` ou `publie` ; seul `publie` sort sur les routes publiques |
| `cree_le`, `maj_le` | horodatage ISO | posés par la boutique |

Les prix publiés par ces routes sont **ceux que la boutique oppose au navigateur** au paiement : le site ne peut
pas afficher un prix que la boutique ignore.

## Les routes

Préfixe `/v1`. Corps JSON en UTF-8, 64 Ko au plus. Erreurs : `{ "erreur": "<code>", "champs"?: ["chemin.du.champ"] }`.

### Publiques (clé publique, CORS limité aux origines déclarées du site)

| Route | Réponse |
|---|---|
| `GET /v1/produits` | `200 { produits: Produit[] }` : publiés seulement, triés par `nom` |
| `GET /v1/produits/:slug` | `200 Produit` publié, sinon `404 introuvable` |

### Gestion (clé privée)

`/v1/admin/*` est déjà pris par la lucarne `/admin` des boutiques edge (session par code e-mail) : la gestion par
clé privée vit sous `/v1/gestion/*`, pour qu'aucune route n'ait deux modes d'authentification.

| Route | Effet |
|---|---|
| `GET /v1/gestion/produits?statut=&apres=&limite=` | tous les produits, brouillons compris ; pagination par curseur (`apres` = dernier `id` vu, `limite` ≤ 100) |
| `GET /v1/gestion/produits/:id` | un produit |
| `POST /v1/gestion/produits` | crée ; `201 Produit` ; `409 slug_pris` |
| `PATCH /v1/gestion/produits/:id` | modifie les champs fournis ; exige `si_maj_le` (la valeur lue) : `409 modifie_ailleurs` si quelqu'un a écrit entre-temps |
| `GET /v1/gestion/commandes?apres=&limite=` | commandes, de la plus récente à la plus ancienne (lecture) |
| `GET /v1/gestion/clients?apres=&limite=` | clients déduits des commandes et des demandes : adresse, nom, nombre de commandes, dernière date (lecture) |
| `GET /v1/gestion/utilisateurs` | personnes qui administrent la boutique (lecture) |
| `GET /v1/gestion/journal?apres=&limite=` | le journal des écritures (lecture) |

Formes des listes : `{ produits, suivant }`, `{ commandes, suivant }`, `{ clients, suivant }` (client :
`adresse`, `nom`, `nombre_commandes`, `nombre_demandes`, `derniere_date`), `{ entrees, suivant }` pour le journal,
`{ utilisateurs }` (`email`, `autorise`, `derniere_session`). `suivant` vaut `null` sur la dernière page.

La gestion n'a pas de CORS : un appel portant un en-tête `Origin` est refusé (403). Elle ne s'appelle que de
serveur à serveur. Débit : 120 requêtes par minute par clé en gestion, 300 par minute par IP et par site en lecture
publique.

Pas de `DELETE` : on retire un produit en le repassant en `brouillon`. Une suppression ne se rattrape pas, un
brouillon si.

### Validation et refus

- Chaque entrée est validée champ par champ (schéma strict : un champ inconnu est refusé, `400 validation` avec
  son chemin).
- Débit plafonné par clé ; au-delà, `429` avec `Retry-After`.
- Une écriture sans `x-acteur` lisible est refusée (`400 acteur_absent`).

## Le journal des écritures

Chaque `POST` et `PATCH` de gestion ajoute une ligne, dans la même transaction que l'écriture :

| Champ | Contenu |
|---|---|
| `quand` | horodatage serveur |
| `acteur` | la valeur de `x-acteur` |
| `objet`, `objet_id` | `produit`, son `id` |
| `action` | `creation` ou `modification` |
| `avant`, `apres` | l'état complet avant et après (null à la création) |

Le journal ne s'écrit que par la boutique et ne se modifie jamais.

## Le catalogue poussé par un CMS (`PUT /v1/catalogue`)

Les boutiques edge recevaient leur catalogue serveur du CMS Payload au build. Une boutique gérée par Builder n'a
qu'**une** source : `PUT /v1/catalogue` y est refusé (`409 catalogue_gere_par_builder`) dès qu'un produit y a été
créé par `/v1/gestion`, pour qu'un ancien build ne puisse pas écraser une fiche éditée.

## Côté Builder

- Une table `boutiques` relie un projet à une boutique : URL de l'API, identifiant du site, clé publique, clé
  privée chiffrée au repos (AES-256-GCM, clé maîtresse en Variable Nomad, jamais dans le dépôt).
- Le panneau « Données » de l'éditeur liste, crée et modifie les produits (image comprise : envoyée dans
  `public/produits/` du projet, servie par le site), puis montre commandes, clients et utilisateurs en lecture.
- La fiche produit est **un gabarit** (`app/produit/[slug]/page.tsx`) branché sur l'API publique, jamais une page
  par produit. Le canevas la prévisualise avec le produit choisi dans le panneau.
