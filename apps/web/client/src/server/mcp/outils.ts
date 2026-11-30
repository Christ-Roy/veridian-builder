/**
 * Outils MCP de Builder. Noms SANS préfixe : le Hub préfixe déjà par l'app (« builder.projets_lister » côté IA ; le
 * 30/11 notre préfixe donnait « builder.builder.… »). Chaque outil :
 *  - vérifie l'espace (tenant_id signé, obligatoire) et l'appartenance du projet à l'utilisateur ;
 *  - les écritures exigent un tour ouvert par Builder, lié au propriétaire, à l'espace et au projet ; chacune est journalisée ;
 *  - les chemins sont bornés au projet, les tailles aussi.
 * Aucun outil n'ouvre de tour : c'est l'acte de Builder (message du chat, « Construire »), jamais celui de l'IA.
 */
import { z } from 'zod';

import type { Entrepot, TourMcp } from './entrepot';
import type { Contexte, Outil } from './protocole';
import type { AtelierMcp, Porteur } from './tours';
import { normaliserChemin, normaliserDossier } from './chemin';
import { appelDemon } from './demon';
import { CONTENU_MAX_OCTETS } from './limites';
import { McpErreur } from './protocole';
import { enregistrerEcriture, exigerTour, ouvrirTour } from './tours';

/** Contenu renvoyé par fichier_lire : au-delà, tronqué avec un avis (sorties bornées). */
export const LECTURE_MAX_CARACTERES = 12_000;

export interface DepsOutils {
    entrepot: Entrepot;
    atelier: AtelierMcp | null;
    f: typeof fetch;
    maintenant: () => Date;
    /** lance ou réutilise l'atelier du projet (seul outil qui peut dispatcher) */
    dispatcher?: (
        projet: string,
    ) => Promise<{ agentUrl: string; apercuUrl: string; jeton: string }>;
    /**
     * refus en clair d'allumer l'atelier de ce projet pour ce compte (plan sans atelier, ou plafond d'ateliers allumés
     * atteint : lib/plans.ts), ou null
     */
    refusAtelier: (sub: string, projet: string) => Promise<string | null>;
    /** questions de l'utilisateur (claim `tour` du Hub) qui ont déjà ouvert un tour Builder : jamais une seconde fois */
    approbations: { premier(id: string): boolean; contient(id: string): boolean };
    /** attente maximale du démon après un réveil (défaut ATTENTE_DEMON_MS) ; injectée par les tests */
    attenteDemonMs?: number;
    /** pause entre deux sondes de /health ; injectée par les tests */
    pause?: (ms: number) => Promise<void>;
}

/**
 * Un atelier réveillé répond en 20 à 60 s (mesuré le 30/11 : 21 s, image en cache). Borne dure : le Hub attend un outil
 * 95 s au plus (Cloudflare coupe à 100 s). Au-delà de 85 s, réponse immédiate `atelier_en_reveil` : l'IA rejoue.
 */
export const ATTENTE_DEMON_MS = 85_000;
export const MESSAGE_EN_REVEIL = "L'atelier du projet démarre, réessayez dans 30 s";

const uuid = z.string().uuid();
const schemaChemin = z.string().max(256);

function schema<T extends z.ZodRawShape>(forme: T) {
    return z.object(forme).strict();
}

/** Arguments validés, erreur MCP stable sinon. */
function valider<E extends z.ZodType>(entree: E, args: unknown): z.output<E> {
    const r = entree.safeParse(args ?? {});
    if (!r.success) throw new McpErreur('arguments_invalides', 400);
    return r.data;
}

/** Espace (relié, membre) puis appartenance du projet, et lien du projet à CET espace. */
async function verifierAcces(deps: DepsOutils, ctx: Contexte, projetId: string) {
    if (ctx.tenantId === undefined) throw new McpErreur('tenant_requis', 403);
    if (!(await deps.entrepot.espaceRelie(ctx.tenantId)))
        throw new McpErreur('tenant_not_linked', 403);
    if (!(await deps.entrepot.estMembreEspace(ctx.sub, ctx.tenantId)))
        throw new McpErreur('tenant_forbidden', 403);
    const projet = await deps.entrepot.projet(ctx.sub, projetId);
    if (!projet) throw new McpErreur('projet_introuvable', 404);
    if (projet.hubTenantId !== ctx.tenantId) throw new McpErreur('projet_hors_espace', 403);
    return projet;
}

/** Attend que le démon réponde `/health` 200 (atelier tout juste dispatché : le relais rend 503 avant). */
async function attendreDemon(deps: DepsOutils, agentUrl: string): Promise<void> {
    const max = deps.attenteDemonMs ?? ATTENTE_DEMON_MS;
    const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const debut = Date.now();
    for (let n = 0; ; n++) {
        try {
            const r = await deps.f(`${agentUrl.replace(/\/+$/, '')}/health`, { cache: 'no-store' });
            if (r.ok) return;
        } catch {
            // pas encore prêt
        }
        if (Date.now() - debut >= max) throw new McpErreur('atelier_en_reveil', 503, MESSAGE_EN_REVEIL);
        await pause(Math.min(1000 * (n + 1), 5000));
    }
}

/**
 * Session du démon du projet. Atelier éteint : il est RÉVEILLÉ (Hub et Robert, 30/11, « Lovable-like » : la question de
 * l'utilisateur suffit, comme l'ouverture de l'éditeur), à la seule condition de la porte d'accès du compte. Sans
 * dispatcher (interrupteur éteint), refus explicite.
 */
async function sessionAtelier(deps: DepsOutils, ctx: Contexte, projetId: string) {
    if (!deps.atelier) throw new McpErreur('atelier_indisponible', 503);
    if (await deps.atelier.trouver(projetId)) return deps.atelier.session(projetId);
    if (!deps.dispatcher)
        throw new McpErreur('atelier_eteint', 409, "Lancez l'aperçu pour démarrer l'atelier");
    const refus = await deps.refusAtelier(ctx.sub, projetId);
    if (refus) throw new McpErreur('atelier_non_ouvert', 403, refus);
    const reveil = await deps.dispatcher(projetId);
    await attendreDemon(deps, reveil.agentUrl);
    return deps.atelier.session(projetId);
}

function porteur(ctx: Contexte): Porteur {
    return { sub: ctx.sub, tenantId: ctx.tenantId! };
}

export function creerOutils(deps: DepsOutils): Outil[] {
    const tours = {
        entrepot: deps.entrepot,
        atelier: deps.atelier,
        f: deps.f,
        maintenant: deps.maintenant,
    };

    const projetsLister: Outil = {
        nom: 'projets_lister',
        description: "Liste les projets Builder auxquels vous avez accès, dans l'espace courant.",
        entree: schema({}),
        lecture: true,
        ecriture: false,
        async executer(args, ctx) {
            valider(schema({}), args);
            if (ctx.tenantId === undefined) throw new McpErreur('tenant_requis', 403);
            if (!(await deps.entrepot.espaceRelie(ctx.tenantId)))
                throw new McpErreur('tenant_not_linked', 403);
            if (!(await deps.entrepot.estMembreEspace(ctx.sub, ctx.tenantId)))
                throw new McpErreur('tenant_forbidden', 403);
            const projets = await deps.entrepot.projetsDe(ctx.sub, ctx.tenantId);
            return { projets: projets.map((p) => ({ id: p.id, nom: p.nom })) };
        },
    };

    const fichiersLister: Outil = {
        nom: 'fichiers_lister',
        description: "Liste les fichiers et dossiers d'un dossier du projet (vide = racine).",
        entree: schema({ projet: uuid, dossier: schemaChemin.optional() }),
        lecture: true,
        ecriture: false,
        async executer(args, ctx) {
            const a = valider(schema({ projet: uuid, dossier: schemaChemin.optional() }), args);
            await verifierAcces(deps, ctx, a.projet);
            const s = await sessionAtelier(deps, ctx, a.projet);
            const r = await appelDemon(deps.f, s, '/v1/fs/list', {
                path: normaliserDossier(a.dossier),
            });
            return { entrees: r.files ?? [] };
        },
    };

    const fichierLire: Outil = {
        nom: 'fichier_lire',
        description:
            'Lit un fichier texte du projet. Contenu tronqué au-delà de 12 000 caractères.',
        entree: schema({ projet: uuid, chemin: schemaChemin }),
        lecture: true,
        ecriture: false,
        async executer(args, ctx) {
            const a = valider(schema({ projet: uuid, chemin: schemaChemin }), args);
            const chemin = normaliserChemin(a.chemin, { ecriture: false });
            await verifierAcces(deps, ctx, a.projet);
            const s = await sessionAtelier(deps, ctx, a.projet);
            const r = await appelDemon(deps.f, s, '/v1/fs/read', {
                path: chemin,
                encoding: 'utf8',
            });
            const texte = String(r.content ?? '');
            const tronque = texte.length > LECTURE_MAX_CARACTERES;
            return {
                chemin,
                contenu: tronque ? texte.slice(0, LECTURE_MAX_CARACTERES) : texte,
                tronque,
            };
        },
    };

    const ecrire = (
        nom: 'fichier_ecrire' | 'fichier_creer',
        ecraser: boolean,
    ): Outil => ({
        nom,
        description: ecraser
            ? 'Écrit un fichier du projet (remplace le contenu). Exige un tour ouvert par Builder.'
            : "Crée un fichier du projet (refuse s'il existe). Exige un tour ouvert par Builder.",
        entree: schema({
            projet: uuid,
            chemin: schemaChemin,
            contenu: z.string().max(CONTENU_MAX_OCTETS),
        }),
        lecture: false,
        ecriture: true,
        async executer(args, ctx) {
            const a = valider(
                schema({
                    projet: uuid,
                    chemin: schemaChemin,
                    contenu: z.string().max(CONTENU_MAX_OCTETS),
                }),
                args,
            );
            const chemin = normaliserChemin(a.chemin, { ecriture: true });
            const octets = Buffer.byteLength(a.contenu, 'utf8');
            if (octets > CONTENU_MAX_OCTETS) throw new McpErreur('contenu_trop_grand', 413);
            await verifierAcces(deps, ctx, a.projet);
            const ecrireDans = async (s: Awaited<ReturnType<typeof sessionAtelier>>, tour: TourMcp) => {
                await appelDemon(deps.f, s, '/v1/fs/write', {
                    path: chemin,
                    content: a.contenu,
                    encoding: 'utf8',
                    overwrite: ecraser,
                });
                await enregistrerEcriture(tours, tour, chemin, octets);
            };
            // Deux sources d'autorisation (Hub et Robert, 30/11, « simple, Lovable-like ») : un tour ouvert par
            // Builder (message dans son chat), OU une question de l'utilisateur dans l'atelier du Hub (claims signés
            // `initiative: utilisateur` + `tour`). Le premier appel d'une question ouvre un tour Builder (commit
            // annulable, journal, 10 min glissantes) ; ses écritures suivantes y passent. Une question déjà vue dont
            // le tour est fermé ne rouvre rien. Sinon : refus, avant tout appel à l'atelier.
            const approuvee =
                ctx.initiative === 'utilisateur' && typeof ctx.approbation === 'string';
            const ouvert = await deps.entrepot.tourOuvert(
                ctx.sub,
                a.projet,
                porteur(ctx).tenantId,
                deps.maintenant(),
            );
            // L'atelier est réveillé AVANT l'ouverture du tour : son commit de départ (base de l'annulation) existe.
            if (ouvert) {
                const s = await sessionAtelier(deps, ctx, a.projet);
                await ecrireDans(s, await exigerTour(tours, porteur(ctx), a.projet));
            } else if (approuvee && !deps.approbations.contient(ctx.approbation!)) {
                // Réveil AVANT de retenir la question : si l'atelier démarre encore (`atelier_en_reveil`), l'IA rejoue
                // la même question et elle reste valable.
                const s = await sessionAtelier(deps, ctx, a.projet);
                if (!deps.approbations.premier(ctx.approbation!)) await exigerTour(tours, porteur(ctx), a.projet);
                await ecrireDans(s, await ouvrirTour(tours, porteur(ctx), a.projet));
            } else {
                await exigerTour(tours, porteur(ctx), a.projet); // lève tour_requis
            }
            return { chemin, octets };
        },
    });

    const apercu: Outil = {
        nom: 'apercu_lancer',
        description: "Lance (ou relance) l'aperçu du projet et donne son adresse.",
        entree: schema({ projet: uuid, relancer: z.boolean().optional() }),
        lecture: false,
        ecriture: false,
        async executer(args, ctx) {
            const a = valider(schema({ projet: uuid, relancer: z.boolean().optional() }), args);
            await verifierAcces(deps, ctx, a.projet);
            // Porte d'accès d'abord : un compte hors porte ne déclenche AUCUN dispatch.
            const refus = await deps.refusAtelier(ctx.sub, a.projet);
            if (refus) throw new McpErreur('atelier_non_ouvert', 403, refus);
            if (!deps.dispatcher) throw new McpErreur('atelier_indisponible', 503);
            const s = await deps.dispatcher(a.projet);
            await attendreDemon(deps, s.agentUrl);
            await appelDemon(deps.f, s, `/v1/tasks/dev/${a.relancer ? 'restart' : 'start'}`, {});
            return { url: s.apercuUrl };
        },
    };

    return [
        projetsLister,
        fichiersLister,
        fichierLire,
        ecrire('fichier_ecrire', true),
        ecrire('fichier_creer', false),
        apercu,
    ];
}
