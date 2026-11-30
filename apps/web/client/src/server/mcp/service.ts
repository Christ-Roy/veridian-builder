import { eq } from 'drizzle-orm';

import type { DrizzleDb } from '@onlook/db';
import { conversations } from '@onlook/db';

import type { DepsTours, Porteur } from './tours';
import { orchestrateurDepuisEnv, urlApercu } from '@/server/atelier';
import { atelierParProjet } from '@/server/atelier/rattachement';
import { appelDemon } from './demon';
import { entrepotDrizzle } from './entrepot';
import { annulerDernierTour, fermerTour, ouvrirTour } from './tours';

/**
 * Points d'entrée côté Builder pour les tours : ouverture sur un geste de l'utilisateur (message du chat, « Construire »),
 * fermeture en fin de flux, annulation, fichiers du dernier tour. Ce module ne sert qu'aux routes Builder, jamais à l'IA.
 */

function depsDe(db: DrizzleDb): DepsTours {
    const orchestrateur = orchestrateurDepuisEnv();
    return {
        entrepot: entrepotDrizzle(db),
        // le tour vise l'atelier du projet (branche par défaut), celui que l'éditeur modifie
        atelier: orchestrateur ? atelierParProjet(db, orchestrateur, { urlApercu }) : null,
        f: fetch,
        maintenant: () => new Date(),
    };
}

/**
 * Porteur d'un tour pour ce projet : utilisateur membre du projet ET de l'espace du projet. Sans espace : null (aucun tour).
 */
async function porteurDuProjet(
    db: DrizzleDb,
    sub: string,
    projetId: string,
): Promise<Porteur | null> {
    const e = entrepotDrizzle(db);
    const projet = await e.projet(sub, projetId);
    if (!projet?.hubTenantId) return null;
    if (!(await e.estMembreEspace(sub, projet.hubTenantId))) return null;
    return { sub, tenantId: projet.hubTenantId };
}

async function projetDeConversation(db: DrizzleDb, conversationId: string): Promise<string | null> {
    const [c] = await db
        .select({ projectId: conversations.projectId })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
    return c?.projectId ?? null;
}

/** Ouvre le tour quand l'utilisateur envoie un message. Une erreur n'empêche jamais le message : l'écriture sera refusée. */
export async function ouvrirTourPourMessage(
    db: DrizzleDb,
    sub: string,
    conversationId: string,
): Promise<void> {
    try {
        const projetId = await projetDeConversation(db, conversationId);
        const porteur = projetId ? await porteurDuProjet(db, sub, projetId) : null;
        if (projetId && porteur) await ouvrirTour(depsDe(db), porteur, projetId);
    } catch (e) {
        console.error(
            '[mcp][tour] ouverture impossible au message',
            e instanceof Error ? e.message : String(e),
        );
    }
}

/** Ferme le tour du projet de la conversation, en fin de flux. Une erreur est journalisée, jamais propagée. */
export async function fermerTourPourConversation(
    db: DrizzleDb,
    sub: string,
    conversationId: string,
): Promise<void> {
    try {
        const projetId = await projetDeConversation(db, conversationId);
        const porteur = projetId ? await porteurDuProjet(db, sub, projetId) : null;
        if (projetId && porteur) await fermerTour(depsDe(db), porteur, projetId);
    } catch (e) {
        console.error(
            '[mcp][tour] fermeture impossible en fin de flux',
            e instanceof Error ? e.message : String(e),
        );
    }
}

/** Ouverture explicite (clic « Construire »). Rend null si l'utilisateur n'a pas le projet dans un espace. */
export async function ouvrirTourPourProjet(db: DrizzleDb, sub: string, projetId: string) {
    const porteur = await porteurDuProjet(db, sub, projetId);
    if (!porteur) return null;
    return ouvrirTour(depsDe(db), porteur, projetId);
}

export async function fermerTourPourProjet(
    db: DrizzleDb,
    sub: string,
    projetId: string,
): Promise<number | null> {
    const porteur = await porteurDuProjet(db, sub, projetId);
    if (!porteur) return null;
    return fermerTour(depsDe(db), porteur, projetId);
}

export async function annulerTourPourProjet(db: DrizzleDb, sub: string, projetId: string) {
    const porteur = await porteurDuProjet(db, sub, projetId);
    if (!porteur) return null;
    return annulerDernierTour(depsDe(db), porteur, projetId);
}

/** Fichiers modifiés par le dernier tour fermé (diff des deux commits). Vide si rien ou atelier éteint. */
/** Vrai si un tour est ouvert pour ce propriétaire sur ce projet (réponse de l'IA en cours, écritures à venir). */
export async function tourEnCours(db: DrizzleDb, sub: string, projetId: string): Promise<boolean> {
    const porteur = await porteurDuProjet(db, sub, projetId);
    if (!porteur) return false;
    return (await entrepotDrizzle(db).tourOuvert(sub, projetId, porteur.tenantId, new Date())) !== null;
}

export async function fichiersDuDernierTour(
    db: DrizzleDb,
    sub: string,
    projetId: string,
): Promise<string[]> {
    const porteur = await porteurDuProjet(db, sub, projetId);
    if (!porteur) return [];
    const e = entrepotDrizzle(db);
    const dernier = await e.dernierTourFerme(sub, projetId);
    // Vue par PROJET (atelier de la branche par défaut), comme l'ouverture et l'annulation. Le 30/11, cette lecture
    // cherchait l'atelier par l'identifiant du projet : jamais trouvé, « fichiers du tour : 0 » à chaque tour.
    const atelier = depsDe(db).atelier;
    if (
        !dernier?.commitDebut ||
        !dernier.commitFin ||
        !atelier ||
        !(await atelier.trouver(projetId))
    )
        return [];
    const r = await appelDemon(fetch, await atelier.session(projetId), '/v1/git/fichiers', {
        de: dernier.commitDebut,
        a: dernier.commitFin,
    });
    return Array.isArray(r.fichiers) ? (r.fichiers as string[]) : [];
}
