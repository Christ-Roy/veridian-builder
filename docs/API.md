# Veridian Builder : référence d'API et des deux CLI

> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, procédures tRPC, outils MCP, registre du CLI).
> Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.

## Deux CLI, un seul code (`cli/builder_cli.py`)

| | `builder-admin` (Veridian) | `builder` (client) |
|---|---|---|
| Qui | l'opérateur, sur le bastion | une organisation cliente, un script, son IA |
| Authentification | secret du Hub (HMAC v2) pour le contrat Hub, gestes d'identité par le CLI `hub` | sa connexion Veridian (`veridian login`) ; les outils MCP de Builder par la porte du Hub (`veridian builder`) |
| Portée | toute la plateforme | ses projets, dans l'espace choisi (`--org`) |
| Refus | — | toute commande d'administration, AVANT tout appel réseau |

Installation sur le bastion : `ln -s $PWD/cli/builder-admin ~/bin/builder-admin` (et `cli/builder` pour le client).
Cible : `BUILDER_URL` (défaut `https://builder.app.veridian.site`). Codes de sortie : 0 fait, 1 refusé, 2 erreur ou non abouti.

Organisation as code : `builder-admin appliquer <fichier> [--a-blanc]`, voir `docs/ORGANISATION-AS-CODE.md`.

## Commandes `builder-admin`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `appliquer` | Organisation as code : applique un fichier YAML ou JSON (organisation et responsable au Hub, autres apps cochées, espace Builder et plan, membres pré-inscrits, projets vierges préremplis). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul. | `GET /api/tenants/[id]/status`<br>`POST /api/tenants/provision`<br>`POST /api/tenants/update-plan`<br>`POST /api/tenants/[id]/projets` |
| `espace:etat` | État d'un espace : plan, projets, sites publiés, boutiques reliées. | `GET /api/tenants/[id]/status` |
| `espace:plan` | Pose le plan d'un espace (un plan offert résiste à la facturation). | `POST /api/tenants/update-plan` |
| `espace:provisionner` | Crée ou confirme l'espace d'une organisation du Hub avec son plan (idempotent). | `POST /api/tenants/provision` |
| `espace:supprimer` | Retire la copie du plan d'un espace (ses organisations retombent en freemium ; projets intacts). | `DELETE /api/tenants/[id]` |
| `org:synchroniser` | Document d'organisation du Hub : l'appliquer (--json, ce que le Hub émet quand une organisation coche Builder) ou lire sa version servie (sans --json). | `POST /api/hub/organisations/sync`<br>`GET /api/hub/organisations/sync` |
| `projet:creer-pour` | Crée un projet vierge pour le propriétaire d'un espace (rejouable par le nom ; propriétaire connu de Builder exigé). | `POST /api/tenants/[id]/projets` |
| `utilisateur` | Un compte Builder par son adresse ou son hub_user_id : espace (organisation) retenu à l'entrée OIDC. | `GET /api/users/by-email` |

## Commandes `builder`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `apercu` | Lance (ou relance avec --relancer) l'aperçu du projet et donne son adresse. | `POST /api/mcp`<br>outil `apercu_lancer` |
| `boutique` | Boutique reliée au projet, ou aucune. | `POST /api/mcp`<br>outil `boutique_etat` → `boutique.etat` |
| `boutique:delier` | Délie la boutique du projet (exige --confirmer ; la boutique elle-même ne change pas). | `POST /api/mcp`<br>outil `boutique_delier` → `boutique.delier` |
| `boutique:gabarits` | Gabarits de la boutique posés dans le projet. | `POST /api/mcp`<br>outil `boutique_fichiers` → `boutique.fichiers` |
| `boutique:utilisateurs` | Utilisateurs du back-office de la boutique reliée. | `POST /api/mcp`<br>outil `boutique_utilisateurs` → `boutique.utilisateurs` |
| `clients` | Clients de la boutique reliée (par page). | `POST /api/mcp`<br>outil `boutique_clients` → `boutique.clients` |
| `commandes` | Commandes de la boutique reliée (par page). | `POST /api/mcp`<br>outil `boutique_commandes` → `boutique.commandes` |
| `domaines` | Domaines du projet : aperçu et domaine publié. | `POST /api/mcp`<br>outil `domaines_lister` → `domain.getAll` |
| `fichier:creer` | Crée un fichier du projet, refusé s'il existe (exige un tour ouvert par Builder). | `POST /api/mcp`<br>outil `fichier_creer` |
| `fichier:ecrire` | Remplace un fichier du projet (exige un tour ouvert par Builder) : contenu par --contenu ou @fichier. | `POST /api/mcp`<br>outil `fichier_ecrire` |
| `fichier:lire` | Lit un fichier texte du projet. | `POST /api/mcp`<br>outil `fichier_lire` |
| `fichiers` | Fichiers d'un dossier du projet (vide = racine). | `POST /api/mcp`<br>outil `fichiers_lister` |
| `invitations` | Invitations en attente sur le projet. | `POST /api/mcp`<br>outil `invitations_lister` → `invitation.list` |
| `membres` | Personnes qui ont accès au projet. | `POST /api/mcp`<br>outil `membres_lister` → `member.list` |
| `outil` | Exécute un outil MCP par son nom : builder outil publication_etat '{"projectId":"…"}' [--org …]. | `POST /api/mcp` |
| `outils` | Les outils MCP de Builder ouverts à votre compte (`veridian builder`). | `POST /api/mcp` |
| `produit:creer` | Ajoute un produit : --json '{"nom","prix",…}' (ou @fichier.json). | `POST /api/mcp`<br>outil `boutique_produit_creer` → `boutique.creerProduit` |
| `produit:modifier` | Modifie un produit : --json '{…}' (champs de l'outil boutique_produit_modifier). | `POST /api/mcp`<br>outil `boutique_produit_modifier` → `boutique.modifierProduit` |
| `produits` | Produits de la boutique reliée (par page). | `POST /api/mcp`<br>outil `boutique_produits` → `boutique.produits` |
| `projet` | Un projet : nom, description, dates, aperçu. | `POST /api/mcp`<br>outil `projet_lire` → `project.get` |
| `projet:creer` | Crée un projet vierge dans l'espace choisi (--org) ; l'atelier démarre à la première ouverture. | `POST /api/mcp`<br>outil `projet_creer` → `project.creerVide` |
| `projet:renommer` | Renomme un projet (et sa description avec --description). | `POST /api/mcp`<br>outil `projet_modifier` → `project.update` |
| `projet:supprimer` | Supprime un projet dont vous êtes propriétaire (exige --confirmer). | `POST /api/mcp`<br>outil `projet_supprimer` → `project.delete` |
| `projets` | Vos projets Builder dans l'espace choisi. | `POST /api/mcp`<br>outil `projets_lister` |
| `publication` | État de publication du site du projet. | `POST /api/mcp`<br>outil `publication_etat` → `publish.etat` |
| `publication:retirer` | Retire le site publié (exige --confirmer). | `POST /api/mcp`<br>outil `publication_retirer` → `publish.depublier` |
| `publication:revenir` | Remet en ligne la version publiée précédente. | `POST /api/mcp`<br>outil `publication_revenir` → `publish.revenir` |
| `publier` | Publie le site du projet sous <slug>.agence-veridian.fr (plan requis). | `POST /api/mcp`<br>outil `publication_publier` → `publish.publier` |

## Commandes communes aux deux

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `fichier:public` | Télécharge un fichier public de l'app (image de produit, logo) : <bucket>/<chemin>. | `GET /api/fichiers/[...cle]` |
| `sante` | État de l'app (base comprise) et version servie. | `GET /api/health` |
| `site` | Lit une page d'un site publié (<slug>.agence-veridian.fr) ; --entetes : statut et en-têtes seuls (HEAD). | `GET /site-publie/[[...chemin]]`<br>`HEAD /site-publie/[[...chemin]]` |

## Routes HTTP et procédures tRPC

19 routes HTTP et 109 procédures tRPC (requête en GET, mutation en POST sur `/api/trpc/<chemin>`) : 33 couvertes par une commande, 95 réservées à l'écran ou à une machine, chacune avec sa raison.

| Méthode | Route | Fichier | Couverte par |
|---|---|---|---|
| POST | `/api/auth/backchannel-logout` | `apps/web/client/src/app/api/auth/backchannel-logout/route.ts` | machine : déconnexion OIDC poussée par le Hub (jeton de déconnexion signé). |
| GET | `/api/auth/login` | `apps/web/client/src/app/api/auth/login/route.ts` | écran : départ vers le Hub pour se connecter ; en CLI : `veridian login`. |
| POST | `/api/auth/logout` | `apps/web/client/src/app/api/auth/logout/route.ts` | écran : bouton « Se déconnecter » ; en CLI : `veridian logout`. |
| POST | `/api/chat` | `apps/web/client/src/app/api/chat/route.ts` | écran : flux du chat IA de l'éditeur (outils exécutés dans le navigateur, initiative de l'utilisateur) ; jamais en script. |
| GET | `/api/fichiers/[...cle]` | `apps/web/client/src/app/api/fichiers/[...cle]/route.ts` | `builder[-admin] fichier:public` |
| GET | `/api/health` | `apps/web/client/src/app/api/health/route.ts` | `builder[-admin] sante` |
| GET | `/api/hub/organisations/sync` | `apps/web/client/src/app/api/hub/organisations/sync/route.ts` | `builder-admin org:synchroniser` |
| POST | `/api/hub/organisations/sync` | `apps/web/client/src/app/api/hub/organisations/sync/route.ts` | `builder-admin org:synchroniser` |
| GET | `/api/mcp` | `apps/web/client/src/app/api/mcp/route.ts` | machine : 405, le MCP ne se sert qu'en POST (`builder outils`). |
| POST | `/api/mcp` | `apps/web/client/src/app/api/mcp/route.ts` | `builder apercu`, `builder boutique:delier`, `builder boutique:gabarits`, `builder boutique:utilisateurs`, `builder boutique`, `builder clients`, `builder commandes`, `builder domaines`, `builder fichier:creer`, `builder fichier:ecrire`, `builder fichier:lire`, `builder fichiers`, `builder invitations`, `builder membres`, `builder outil`, `builder outils`, `builder produit:creer`, `builder produit:modifier`, `builder produits`, `builder projet:creer`, `builder projet:renommer`, `builder projet:supprimer`, `builder projet`, `builder projets`, `builder publication:retirer`, `builder publication:revenir`, `builder publication`, `builder publier` |
| DELETE | `/api/tenants/[id]` | `apps/web/client/src/app/api/tenants/[id]/route.ts` | `builder-admin espace:supprimer` |
| POST | `/api/tenants/[id]/projets` | `apps/web/client/src/app/api/tenants/[id]/projets/route.ts` | `builder-admin appliquer`, `builder-admin projet:creer-pour` |
| GET | `/api/tenants/[id]/status` | `apps/web/client/src/app/api/tenants/[id]/status/route.ts` | `builder-admin appliquer`, `builder-admin espace:etat` |
| POST | `/api/tenants/provision` | `apps/web/client/src/app/api/tenants/provision/route.ts` | `builder-admin appliquer`, `builder-admin espace:provisionner` |
| POST | `/api/tenants/update-plan` | `apps/web/client/src/app/api/tenants/update-plan/route.ts` | `builder-admin appliquer`, `builder-admin espace:plan` |
| GET | `/api/trpc/boutique.clients` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder clients` |
| GET | `/api/trpc/boutique.commandes` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder commandes` |
| POST | `/api/trpc/boutique.creerProduit` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder produit:creer` |
| POST | `/api/trpc/boutique.delier` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder boutique:delier` |
| GET | `/api/trpc/boutique.etat` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder boutique` |
| GET | `/api/trpc/boutique.fichiers` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder boutique:gabarits` |
| POST | `/api/trpc/boutique.modifierProduit` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder produit:modifier` |
| GET | `/api/trpc/boutique.produits` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder produits` |
| POST | `/api/trpc/boutique.relier` | `apps/web/client/src/server/api/routers/boutique/index.ts` | écran : la clé privée de la boutique se saisit dans l'écran ; elle ne transite jamais par la porte MCP ni un journal. |
| GET | `/api/trpc/boutique.utilisateurs` | `apps/web/client/src/server/api/routers/boutique/index.ts` | `builder boutique:utilisateurs` |
| POST | `/api/trpc/branch.create` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/branch.createBlank` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/branch.delete` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/branch.fork` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| GET | `/api/trpc/branch.getByProjectId` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/branch.update` | `apps/web/client/src/server/api/routers/project/branch.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/chat.conversation.delete` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.conversation.generateTitle` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| GET | `/api/trpc/chat.conversation.get` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| GET | `/api/trpc/chat.conversation.getAll` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.conversation.update` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.conversation.upsert` | `apps/web/client/src/server/api/routers/chat/conversation.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.delete` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| GET | `/api/trpc/chat.message.getAll` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.replaceConversationMessages` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.update` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.updateCheckpoints` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.upsert` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.message.upsertMany` | `apps/web/client/src/server/api/routers/chat/message.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| POST | `/api/trpc/chat.suggestions.generate` | `apps/web/client/src/server/api/routers/chat/suggestion.ts` | écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder. |
| GET | `/api/trpc/domain.custom.get` | `apps/web/client/src/server/api/routers/domain/custom.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| GET | `/api/trpc/domain.custom.getOwnedDomains` | `apps/web/client/src/server/api/routers/domain/custom.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/domain.custom.remove` | `apps/web/client/src/server/api/routers/domain/custom.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| GET | `/api/trpc/domain.getAll` | `apps/web/client/src/server/api/routers/domain/index.ts` | `builder domaines` |
| POST | `/api/trpc/domain.preview.create` | `apps/web/client/src/server/api/routers/domain/preview.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| GET | `/api/trpc/domain.preview.get` | `apps/web/client/src/server/api/routers/domain/preview.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/domain.verification.create` | `apps/web/client/src/server/api/routers/domain/verify/index.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| GET | `/api/trpc/domain.verification.getActive` | `apps/web/client/src/server/api/routers/domain/verify/index.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/domain.verification.remove` | `apps/web/client/src/server/api/routers/domain/verify/index.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/domain.verification.verify` | `apps/web/client/src/server/api/routers/domain/verify/index.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/domain.verification.verifyOwnedDomain` | `apps/web/client/src/server/api/routers/domain/verify/index.ts` | écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture). |
| POST | `/api/trpc/frame.create` | `apps/web/client/src/server/api/routers/project/frame.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| POST | `/api/trpc/frame.delete` | `apps/web/client/src/server/api/routers/project/frame.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/trpc/frame.get` | `apps/web/client/src/server/api/routers/project/frame.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/trpc/frame.getByCanvas` | `apps/web/client/src/server/api/routers/project/frame.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| POST | `/api/trpc/frame.update` | `apps/web/client/src/server/api/routers/project/frame.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/trpc/github.checkGitHubAppInstallation` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| POST | `/api/trpc/github.generateInstallationUrl` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| GET | `/api/trpc/github.getOrganizations` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| GET | `/api/trpc/github.getRepo` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| GET | `/api/trpc/github.getRepoFiles` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| GET | `/api/trpc/github.getRepositoriesWithApp` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| POST | `/api/trpc/github.handleInstallationCallbackUrl` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| POST | `/api/trpc/github.validate` | `apps/web/client/src/server/api/routers/github.ts` | écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour ». |
| POST | `/api/trpc/invitation.accept` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| POST | `/api/trpc/invitation.create` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| POST | `/api/trpc/invitation.delete` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| GET | `/api/trpc/invitation.get` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| GET | `/api/trpc/invitation.getWithoutToken` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| GET | `/api/trpc/invitation.list` | `apps/web/client/src/server/api/routers/project/invitation.ts` | `builder invitations` |
| GET | `/api/trpc/invitation.suggested` | `apps/web/client/src/server/api/routers/project/invitation.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| GET | `/api/trpc/member.list` | `apps/web/client/src/server/api/routers/project/member.ts` | `builder membres` |
| POST | `/api/trpc/member.remove` | `apps/web/client/src/server/api/routers/project/member.ts` | écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`. |
| POST | `/api/trpc/project.addTag` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : étiquettes de la liste des projets. |
| POST | `/api/trpc/project.captureScreenshot` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : vignette du projet prise dans le navigateur. |
| POST | `/api/trpc/project.create` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : un projet naît d'un atelier tout juste créé par le navigateur (identifiant et adresse de l'atelier) ; en CLI : pas encore (lot « projet créé côté serveur » pour `appliquer`). |
| GET | `/api/trpc/project.createRequest.getPendingRequest` | `apps/web/client/src/server/api/routers/project/createRequest.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/project.createRequest.updateStatus` | `apps/web/client/src/server/api/routers/project/createRequest.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/project.creerVide` | `apps/web/client/src/server/api/routers/project/project.ts` | `builder projet:creer` |
| POST | `/api/trpc/project.delete` | `apps/web/client/src/server/api/routers/project/project.ts` | `builder projet:supprimer` |
| POST | `/api/trpc/project.fork` | `apps/web/client/src/server/api/routers/project/fork.ts` | écran : duplication d'un projet avec son atelier ; même lot que project.create. |
| POST | `/api/trpc/project.generateName` | `apps/web/client/src/server/api/routers/project/project.ts` | machine : nom proposé par l'IA à la création (initiative automatique, refusée en abonnement). |
| GET | `/api/trpc/project.get` | `apps/web/client/src/server/api/routers/project/project.ts` | `builder projet` |
| GET | `/api/trpc/project.getPreviewProjects` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : liste de la page d'accueil ; en CLI : `builder projets`. |
| GET | `/api/trpc/project.getProjectWithCanvas` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/trpc/project.hasAccess` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : garde de la page du projet ; en CLI : `builder projet` (refusé sans accès). |
| GET | `/api/trpc/project.list` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : liste des projets de l'éditeur ; en CLI : `builder projets` (outil projets_lister, filtré par espace). |
| POST | `/api/trpc/project.removeTag` | `apps/web/client/src/server/api/routers/project/project.ts` | écran : étiquettes de la liste des projets. |
| POST | `/api/trpc/project.update` | `apps/web/client/src/server/api/routers/project/project.ts` | `builder projet:renommer` |
| POST | `/api/trpc/publish.depublier` | `apps/web/client/src/server/api/routers/publish/index.ts` | `builder publication:retirer` |
| GET | `/api/trpc/publish.etat` | `apps/web/client/src/server/api/routers/publish/index.ts` | `builder publication` |
| POST | `/api/trpc/publish.publier` | `apps/web/client/src/server/api/routers/publish/index.ts` | `builder publier` |
| POST | `/api/trpc/publish.revenir` | `apps/web/client/src/server/api/routers/publish/index.ts` | `builder publication:revenir` |
| GET | `/api/trpc/sandbox.apercu` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.create` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.createFromGitHub` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.delete` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.fork` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.hibernate` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| GET | `/api/trpc/sandbox.porte` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/sandbox.start` | `apps/web/client/src/server/api/routers/project/sandbox.ts` | écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`. |
| POST | `/api/trpc/settings.delete` | `apps/web/client/src/server/api/routers/project/settings.ts` | écran : réglages d'exécution du projet (commandes de l'atelier). |
| GET | `/api/trpc/settings.get` | `apps/web/client/src/server/api/routers/project/settings.ts` | écran : réglages d'exécution du projet (commandes de l'atelier). |
| POST | `/api/trpc/settings.upsert` | `apps/web/client/src/server/api/routers/project/settings.ts` | écran : réglages d'exécution du projet (commandes de l'atelier). |
| POST | `/api/trpc/tour.annuler` | `apps/web/client/src/server/api/routers/tour/index.ts` | écran : un tour naît d'un message du chat dans l'éditeur, jamais d'un script (règle de l'abonnement Claude). |
| POST | `/api/trpc/tour.fermer` | `apps/web/client/src/server/api/routers/tour/index.ts` | écran : un tour naît d'un message du chat dans l'éditeur, jamais d'un script (règle de l'abonnement Claude). |
| GET | `/api/trpc/tour.fichiers` | `apps/web/client/src/server/api/routers/tour/index.ts` | écran : un tour naît d'un message du chat dans l'éditeur, jamais d'un script (règle de l'abonnement Claude). |
| POST | `/api/trpc/tour.ouvrir` | `apps/web/client/src/server/api/routers/tour/index.ts` | écran : un tour naît d'un message du chat dans l'éditeur, jamais d'un script (règle de l'abonnement Claude). |
| GET | `/api/trpc/usage.get` | `apps/web/client/src/server/api/routers/usage/index.ts` | écran : compteur d'usage affiché dans l'éditeur. |
| POST | `/api/trpc/usage.increment` | `apps/web/client/src/server/api/routers/usage/index.ts` | machine : compteur d'usage tenu par l'éditeur à chaque message. |
| POST | `/api/trpc/usage.revertIncrement` | `apps/web/client/src/server/api/routers/usage/index.ts` | machine : compteur d'usage tenu par l'éditeur (message annulé). |
| POST | `/api/trpc/user.delete` | `apps/web/client/src/server/api/routers/user/user.ts` | refusé par l'app : un compte se supprime au Hub (`hub delete-tenant`). |
| GET | `/api/trpc/user.get` | `apps/web/client/src/server/api/routers/user/user.ts` | écran : compte et préférences ; l'identité vit au Hub (`veridian whoami`). |
| GET | `/api/trpc/user.getById` | `apps/web/client/src/server/api/routers/user/user.ts` | écran : compte et préférences ; l'identité vit au Hub (`veridian whoami`). |
| GET | `/api/trpc/user.settings.get` | `apps/web/client/src/server/api/routers/user/user-settings.ts` | écran : compte et préférences ; l'identité vit au Hub (`veridian whoami`). |
| POST | `/api/trpc/user.settings.upsert` | `apps/web/client/src/server/api/routers/user/user-settings.ts` | écran : compte et préférences ; l'identité vit au Hub (`veridian whoami`). |
| GET | `/api/trpc/userCanvas.get` | `apps/web/client/src/server/api/routers/user/user-canvas.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/trpc/userCanvas.getWithFrames` | `apps/web/client/src/server/api/routers/user/user-canvas.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| POST | `/api/trpc/userCanvas.update` | `apps/web/client/src/server/api/routers/user/user-canvas.ts` | écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur. |
| GET | `/api/users/by-email` | `apps/web/client/src/app/api/users/by-email/route.ts` | `builder-admin utilisateur` |
| GET | `/auth/callback` | `apps/web/client/src/app/auth/callback/route.ts` | écran : retour OIDC du Hub (code + PKCE) ; en CLI : `veridian login`. |
| GET | `/site-publie/[[...chemin]]` | `apps/web/client/src/app/site-publie/[[...chemin]]/route.ts` | `builder[-admin] site` |
| HEAD | `/site-publie/[[...chemin]]` | `apps/web/client/src/app/site-publie/[[...chemin]]/route.ts` | `builder[-admin] site` |

## Outils MCP (`builder outil <nom>`, `veridian builder <nom>`)

Servis par `/api/mcp` derrière la porte du Hub (jeton du Hub, espace signé exigé). Un outil de procédure appelle la procédure tRPC de l'écran (`server/mcp/outils-procedures.ts`) : mêmes contrôles, mêmes plans.

| Outil | Commande | Écrit | Procédure | Description |
|---|---|---|---|---|
| `apercu_lancer` | `builder apercu` | non | — | Lance (ou relance) l'aperçu du projet et donne son adresse. |
| `boutique_clients` | `builder clients` | non | `boutique.clients` | Clients de la boutique reliée, par page (curseur « apres »). |
| `boutique_commandes` | `builder commandes` | non | `boutique.commandes` | Commandes de la boutique reliée, par page (curseur « apres »). |
| `boutique_delier` | `builder boutique:delier` | oui | `boutique.delier` | Délie la boutique du projet (sa clé gardée est effacée ; la boutique elle-même ne change pas). |
| `boutique_etat` | `builder boutique` | non | `boutique.etat` | Boutique reliée au projet (site, adresse de la passerelle), ou aucune. |
| `boutique_fichiers` | `builder boutique:gabarits` | non | `boutique.fichiers` | Gabarits de la boutique posés dans le projet (fiche produit, liste, accueil). |
| `boutique_produit_creer` | `builder produit:creer` | oui | `boutique.creerProduit` | Ajoute un produit à la boutique reliée (nom, prix, stock, description, photo). |
| `boutique_produit_modifier` | `builder produit:modifier` | oui | `boutique.modifierProduit` | Modifie un produit de la boutique reliée (prix, stock, texte, photo). |
| `boutique_produits` | `builder produits` | non | `boutique.produits` | Produits de la boutique reliée, par page (curseur « apres »). |
| `boutique_utilisateurs` | `builder boutique:utilisateurs` | non | `boutique.utilisateurs` | Utilisateurs du back-office de la boutique reliée. |
| `domaines_lister` | `builder domaines` | non | `domain.getAll` | Domaines du projet : adresse d'aperçu et domaine publié. |
| `fichier_creer` | `builder fichier:creer` | oui | — | Crée un fichier du projet (refuse s'il existe). Exige un tour ouvert par Builder. |
| `fichier_ecrire` | `builder fichier:ecrire` | oui | — | Écrit un fichier du projet (remplace le contenu). Exige un tour ouvert par Builder. |
| `fichier_lire` | `builder fichier:lire` | non | — | Lit un fichier texte du projet. Contenu tronqué au-delà de 12 000 caractères. |
| `fichiers_lister` | `builder fichiers` | non | — | Liste les fichiers et dossiers d'un dossier du projet (vide = racine). |
| `invitations_lister` | `builder invitations` | non | `invitation.list` | Invitations en attente sur le projet. |
| `membres_lister` | `builder membres` | non | `member.list` | Personnes qui ont accès au projet, avec leur rôle. |
| `projet_creer` | `builder projet:creer` | oui | `project.creerVide` | Crée un projet vierge dans l'espace choisi (name, description) ; l'atelier démarre à la première ouverture. |
| `projet_lire` | `builder projet` | non | `project.get` | Un projet : nom, description, dates, aperçu. |
| `projet_modifier` | `builder projet:renommer` | oui | `project.update` | Renomme un projet ou change sa description (id, name, metadata). |
| `projet_supprimer` | `builder projet:supprimer` | oui | `project.delete` | Supprime un projet dont vous êtes propriétaire, ses ateliers sont purgés ensuite. |
| `projets_lister` | `builder projets` | non | — | Liste les projets Builder auxquels vous avez accès, dans l'espace courant. |
| `publication_etat` | `builder publication` | non | `publish.etat` | État de publication du site du projet : adresse, version servie, versions précédentes. |
| `publication_publier` | `builder publier` | oui | `publish.publier` | Construit et publie le site du projet sous <slug>.<domaine des sites> (plan requis). |
| `publication_retirer` | `builder publication:retirer` | oui | `publish.depublier` | Retire le site publié (son adresse ne sert plus rien). |
| `publication_revenir` | `builder publication:revenir` | oui | `publish.revenir` | Remet en ligne la version publiée précédente. |
