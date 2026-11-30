/**
 * Tours d'écriture de l'IA. Un tour est OUVERT par Builder, sur un geste de l'utilisateur (message envoyé dans le chat,
 * clic « Construire »). L'outil MCP ne l'ouvre jamais.
 *
 * Un tour est lié au propriétaire (sub), à l'espace (tenant_id) et au projet. Il se FERME à la fin de la réponse (fin de
 * flux du chat), par fermeture explicite, ou à l'expiration (10 min glissantes, prolongées par chaque écriture).
 * Ouverture et fermeture prennent un commit dans le démon (commit_debut / commit_fin) : annulation = `git revert`.
 * Hors tour ouvert, une écriture est refusée.
 */
import type { SessionDemon } from './demon';
import type { Entrepot, TourMcp } from './entrepot';
import { appelDemon } from './demon';
import { McpErreur } from './protocole';

export const DUREE_TOUR_MS = 10 * 60_000;
export const MESSAGE_TOUR_REQUIS =
    'Envoyez un message dans Builder pour autoriser les modifications';

/** Atelier du projet, tel que vu par les outils : jamais de dispatch depuis la lecture ou l'écriture. */
export interface AtelierMcp {
    /** identifiant du job vivant, ou null */
    trouver(projet: string): Promise<string | null>;
    session(projet: string): Promise<SessionDemon>;
}

export interface DepsTours {
    entrepot: Entrepot;
    atelier: AtelierMcp | null;
    f: typeof fetch;
    maintenant: () => Date;
}

/** Espace et propriétaire d'un tour : toujours la session, jamais un argument de l'IA. */
export interface Porteur {
    sub: string;
    tenantId: string;
}

async function sessionVivante(deps: DepsTours, projet: string): Promise<SessionDemon | null> {
    if (!deps.atelier) return null;
    if (!(await deps.atelier.trouver(projet))) return null;
    return await deps.atelier.session(projet);
}

async function commit(deps: DepsTours, s: SessionDemon, message: string): Promise<string> {
    const r = await appelDemon(deps.f, s, '/v1/git/commit', { message });
    if (typeof r.sha !== 'string') throw new McpErreur('atelier_erreur', 502);
    return r.sha;
}

/** Ouvre un tour (appelé par Builder seulement). Ferme les tours précédents de ce propriétaire sur ce projet. */
export async function ouvrirTour(
    deps: DepsTours,
    porteur: Porteur,
    projetId: string,
): Promise<TourMcp> {
    const maintenant = deps.maintenant();
    const fermes = await deps.entrepot.fermerToursOuverts(porteur.sub, projetId, maintenant);
    const s = await sessionVivante(deps, projetId);
    const sha = s ? await commit(deps, s, 'tour : état avant modifications') : null;
    if (sha) for (const id of fermes) await deps.entrepot.fixerCommitFin(id, sha);
    const tour = await deps.entrepot.ouvrirTour(
        porteur.sub,
        projetId,
        porteur.tenantId,
        maintenant,
        new Date(maintenant.getTime() + DUREE_TOUR_MS),
    );
    if (sha) {
        await deps.entrepot.fixerCommitDebut(tour.id, sha);
        return { ...tour, commitDebut: sha };
    }
    return tour;
}

/**
 * Ferme le tour ouvert de ce propriétaire sur ce projet (fin de réponse, ou demande explicite). Idempotent.
 * Le commit de fin se prend AVANT de marquer le tour fermé : un tour fermé a toujours son commit de fin (atelier
 * allumé). Le 30/11, la fermeture venait d'abord : le récapitulatif lisait un tour fermé sans commit de fin pendant le
 * commit (plusieurs secondes sous gVisor) et affichait « 0 fichier », sans bouton « Annuler ce tour ».
 */
export async function fermerTour(
    deps: DepsTours,
    porteur: Porteur,
    projetId: string,
): Promise<number> {
    const ouvert = await deps.entrepot.tourOuvert(
        porteur.sub,
        projetId,
        porteur.tenantId,
        deps.maintenant(),
    );
    const s = ouvert ? await sessionVivante(deps, projetId) : null;
    let sha = s ? await commit(deps, s, 'tour : fin') : null;
    const fermes = await deps.entrepot.fermerToursOuverts(porteur.sub, projetId, deps.maintenant());
    // Tour expiré resté ouvert (non vu par `tourOuvert`) : son commit de fin se prend après, comme avant.
    if (!ouvert && fermes.length > 0) {
        const tardive = await sessionVivante(deps, projetId);
        sha = tardive ? await commit(deps, tardive, 'tour : fin') : null;
    }
    if (sha) for (const id of fermes) await deps.entrepot.fixerCommitFin(id, sha);
    return fermes.length;
}

/** Vérifie le tour ouvert pour une écriture : même propriétaire, même espace, même projet, non expiré. */
export async function exigerTour(
    deps: DepsTours,
    porteur: Porteur,
    projetId: string,
): Promise<TourMcp> {
    const ouvert: TourMcp | null = await deps.entrepot.tourOuvert(
        porteur.sub,
        projetId,
        porteur.tenantId,
        deps.maintenant(),
    );
    if (ouvert === null) throw new McpErreur('tour_requis', 403, MESSAGE_TOUR_REQUIS);
    return ouvert;
}

/** Après une écriture réussie : journal et prolongation glissante. */
export async function enregistrerEcriture(
    deps: DepsTours,
    tour: TourMcp,
    chemin: string,
    octets: number,
): Promise<void> {
    const maintenant = deps.maintenant();
    await deps.entrepot.enregistrerEcriture(tour.id, chemin, octets, maintenant);
    await deps.entrepot.prolonger(tour.id, new Date(maintenant.getTime() + DUREE_TOUR_MS));
}

/** Annule le dernier tour fermé du projet par revert. Refusé si un tour est ouvert. */
export async function annulerDernierTour(
    deps: DepsTours,
    porteur: Porteur,
    projetId: string,
): Promise<{ sha: string }> {
    if (
        await deps.entrepot.tourOuvert(porteur.sub, projetId, porteur.tenantId, deps.maintenant())
    ) {
        throw new McpErreur('tour_ouvert', 409);
    }
    const dernier = await deps.entrepot.dernierTourFerme(porteur.sub, projetId);
    if (!dernier) throw new McpErreur('rien_a_annuler', 404);
    const s = await sessionVivante(deps, projetId);
    if (!s) throw new McpErreur('atelier_eteint', 409);
    let fin = dernier.commitFin;
    if (!fin) {
        fin = await commit(deps, s, 'tour : fin (annulation)');
        await deps.entrepot.fixerCommitFin(dernier.id, fin);
    }
    const r = await appelDemon(deps.f, s, '/v1/git/restaurer', { sha: fin });
    return { sha: String(r.sha ?? '') };
}
