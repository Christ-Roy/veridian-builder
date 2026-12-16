/**
 * Outils MCP qui ouvrent au client, par la porte du Hub (`veridian builder <outil>`, CLI `builder`), les procédures tRPC
 * de l'éditeur qui ont un sens hors de l'écran (Robert, 15/12 : « le CLI doit intégrer toute l'API »). Une seule
 * fonction derrière l'écran et l'outil : l'outil APPELLE la procédure (createCaller), avec l'identité du jeton du Hub ;
 * aucune logique recopiée, mêmes contrôles d'accès, mêmes plans.
 *
 * En plus de la procédure : espace signé exigé (tenant_requis), espace relié et utilisateur membre, projet de CET espace
 * (un projet d'un autre espace du même compte est refusé, comme pour les outils de fichiers). L'espace choisi passe en
 * tête de la copie des organisations : c'est lui que les procédures prennent pour espace (orgs[0]).
 *
 * Le garde de couverture (scripts/ci/api-reference.py) lit OUTILS_PROCEDURES : chaque entrée couvre sa procédure.
 */
import { z } from 'zod';

import type { OrgCopie } from '@onlook/db';

import type { Entrepot } from './entrepot';
import type { Contexte, Outil } from './protocole';
import type { SessionUser } from '@/lib/auth/session';
import { McpErreur } from './protocole';

export interface OutilProcedure {
    nom: string;
    /** chemin tRPC (routeur.procédure) */
    procedure: string;
    description: string;
    /** true : l'outil ne change rien */
    lecture: boolean;
    /** true : l'outil retire ou remplace quelque chose de visible (destructiveHint) */
    destructif?: boolean;
    /** argument qui porte l'identifiant du projet (vérifié dans l'espace) ; null : outil sans projet (création) */
    cleProjet: 'projectId' | 'id' | null;
}

export const OUTILS_PROCEDURES: readonly OutilProcedure[] = [
    {
        nom: 'projet_creer',
        procedure: 'project.creerVide',
        cleProjet: null,
        lecture: false,
        description:
            "Crée un projet vierge dans l'espace choisi (name, description) ; l'atelier démarre à la première ouverture.",
    },
    {
        nom: 'projet_lire',
        procedure: 'project.get',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Un projet : nom, description, dates, aperçu.',
    },
    {
        nom: 'projet_modifier',
        procedure: 'project.update',
        cleProjet: 'id',
        lecture: false,
        description: 'Renomme un projet ou change sa description (id, name, metadata).',
    },
    {
        nom: 'projet_supprimer',
        procedure: 'project.delete',
        cleProjet: 'id',
        lecture: false,
        destructif: true,
        description:
            'Supprime un projet dont vous êtes propriétaire, ses ateliers sont purgés ensuite.',
    },
    {
        nom: 'publication_etat',
        procedure: 'publish.etat',
        cleProjet: 'projectId',
        lecture: true,
        description:
            'État de publication du site du projet : adresse, version servie, versions précédentes.',
    },
    {
        nom: 'publication_publier',
        procedure: 'publish.publier',
        cleProjet: 'projectId',
        lecture: false,
        description:
            'Construit et publie le site du projet sous <slug>.<domaine des sites> (plan requis).',
    },
    {
        nom: 'publication_revenir',
        procedure: 'publish.revenir',
        cleProjet: 'projectId',
        lecture: false,
        destructif: true,
        description: 'Remet en ligne la version publiée précédente.',
    },
    {
        nom: 'publication_retirer',
        procedure: 'publish.depublier',
        cleProjet: 'projectId',
        lecture: false,
        destructif: true,
        description: 'Retire le site publié (son adresse ne sert plus rien).',
    },
    {
        nom: 'domaines_lister',
        procedure: 'domain.getAll',
        cleProjet: 'projectId',
        lecture: true,
        description: "Domaines du projet : adresse d'aperçu et domaine publié.",
    },
    {
        nom: 'membres_lister',
        procedure: 'member.list',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Personnes qui ont accès au projet, avec leur rôle.',
    },
    {
        nom: 'invitations_lister',
        procedure: 'invitation.list',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Invitations en attente sur le projet.',
    },
    {
        nom: 'boutique_etat',
        procedure: 'boutique.etat',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Boutique reliée au projet (site, adresse de la passerelle), ou aucune.',
    },
    {
        nom: 'boutique_delier',
        procedure: 'boutique.delier',
        cleProjet: 'projectId',
        lecture: false,
        destructif: true,
        description:
            'Délie la boutique du projet (sa clé gardée est effacée ; la boutique elle-même ne change pas).',
    },
    {
        nom: 'boutique_fichiers',
        procedure: 'boutique.fichiers',
        cleProjet: 'projectId',
        lecture: true,
        description:
            'Gabarits de la boutique posés dans le projet (fiche produit, liste, accueil).',
    },
    {
        nom: 'boutique_produits',
        procedure: 'boutique.produits',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Produits de la boutique reliée, par page (curseur « apres »).',
    },
    {
        nom: 'boutique_produit_creer',
        procedure: 'boutique.creerProduit',
        cleProjet: 'projectId',
        lecture: false,
        description:
            'Ajoute un produit à la boutique reliée (nom, prix, stock, description, photo).',
    },
    {
        nom: 'boutique_produit_modifier',
        procedure: 'boutique.modifierProduit',
        cleProjet: 'projectId',
        lecture: false,
        description: 'Modifie un produit de la boutique reliée (prix, stock, texte, photo).',
    },
    {
        nom: 'boutique_commandes',
        procedure: 'boutique.commandes',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Commandes de la boutique reliée, par page (curseur « apres »).',
    },
    {
        nom: 'boutique_clients',
        procedure: 'boutique.clients',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Clients de la boutique reliée, par page (curseur « apres »).',
    },
    {
        nom: 'boutique_utilisateurs',
        procedure: 'boutique.utilisateurs',
        cleProjet: 'projectId',
        lecture: true,
        description: 'Utilisateurs du back-office de la boutique reliée.',
    },
];

const UUID = z.string().uuid();

/** Codes tRPC -> HTTP de l'outil (message de la procédure gardé : c'est lui que l'écran affiche). */
const STATUTS: Record<string, number> = {
    BAD_REQUEST: 400,
    PARSE_ERROR: 400,
    UNAUTHORIZED: 403,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    CONFLICT: 409,
    PRECONDITION_FAILED: 409,
    PAYLOAD_TOO_LARGE: 413,
    TOO_MANY_REQUESTS: 429,
};

export interface DepsProcedures {
    entrepot: Pick<Entrepot, 'espaceRelie' | 'estMembreEspace' | 'projet'>;
    /** copie locale du compte (callback OIDC), null s'il n'est jamais entré dans Builder */
    utilisateur: (sub: string) => Promise<Omit<SessionUser, 'sid'> | null>;
    /** appelle la procédure tRPC `chemin` avec cet utilisateur pour session */
    appeler: (chemin: string, user: SessionUser, entree: unknown) => Promise<unknown>;
    /** schéma d'entrée de la procédure (pour tools/list) */
    schemaDe: (chemin: string) => z.ZodType | undefined;
}

function codeTrpc(e: unknown): string | undefined {
    if (
        e &&
        typeof e === 'object' &&
        'code' in e &&
        typeof (e as { code: unknown }).code === 'string'
    ) {
        return (e as { code: string }).code;
    }
    return undefined;
}

/** Projet de CET espace : UUID valide avant la base, membre du projet, projet rattaché à l'espace signé. */
async function verifierProjet(deps: DepsProcedures, ctx: Contexte, id: unknown) {
    if (!UUID.safeParse(id).success) throw new McpErreur('arguments_invalides', 400);
    const projet = await deps.entrepot.projet(ctx.sub, id as string);
    if (!projet) throw new McpErreur('projet_introuvable', 404);
    if (projet.hubTenantId !== ctx.tenantId) throw new McpErreur('projet_hors_espace', 403);
}

export function creerOutilsProcedures(deps: DepsProcedures): Outil[] {
    return OUTILS_PROCEDURES.map((d) => ({
        nom: d.nom,
        description: d.description,
        entree: deps.schemaDe(d.procedure) ?? z.object({}).passthrough(),
        lecture: d.lecture,
        ecriture: false,
        destructif: d.destructif === true,
        async executer(args: unknown, ctx: Contexte) {
            if (ctx.tenantId === undefined) throw new McpErreur('tenant_requis', 403);
            if (!(await deps.entrepot.espaceRelie(ctx.tenantId)))
                throw new McpErreur('tenant_not_linked', 403);
            if (!(await deps.entrepot.estMembreEspace(ctx.sub, ctx.tenantId)))
                throw new McpErreur('tenant_forbidden', 403);
            const brut = (args ?? {}) as Record<string, unknown>;
            if (d.cleProjet !== null) await verifierProjet(deps, ctx, brut[d.cleProjet]);
            const u = await deps.utilisateur(ctx.sub);
            if (!u) throw new McpErreur('hub_user_unknown', 401);
            const orgs: OrgCopie[] = [
                ...u.orgs.filter((o) => o.id === ctx.tenantId),
                ...u.orgs.filter((o) => o.id !== ctx.tenantId),
            ];
            try {
                const r = await deps.appeler(d.procedure, { ...u, orgs, sid: null }, brut);
                // Mutation sans retour : « fait » ; lecture sans objet (pas de site publié…) : « aucun », jamais une réponse vide.
                if (r === undefined) return { fait: true };
                return r ?? { aucun: true };
            } catch (e) {
                const code = codeTrpc(e);
                if (code && code in STATUTS) {
                    const message = e instanceof Error ? e.message : code;
                    throw new McpErreur(
                        code === 'BAD_REQUEST' || code === 'PARSE_ERROR'
                            ? 'arguments_invalides'
                            : code.toLowerCase(),
                        STATUTS[code]!,
                        message,
                    );
                }
                throw e;
            }
        },
    }));
}
