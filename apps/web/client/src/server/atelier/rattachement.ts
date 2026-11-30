/**
 * Atelier d'un projet : celui de sa branche par défaut (`branches.sandbox_id`), la clé que l'éditeur, le MCP et les tours
 * partagent. Le 30/11, le MCP et les tours cherchaient l'atelier par l'identifiant du PROJET : ils ne trouvaient jamais
 * celui de l'éditeur (tour sans fichiers, annulation absente) et en réveillaient un autre, invisible dans l'éditeur.
 *
 * Un projet créé quand la porte de l'atelier était fermée n'a pas d'atelier (`sandbox_id` vide) : à la première
 * ouverture par un compte dans la porte (éditeur ou MCP), il reçoit son propre identifiant comme atelier, et les cadres
 * de la branche l'adresse de l'aperçu.
 */
import { and, asc, desc, eq } from 'drizzle-orm';

import type { DrizzleDb } from '@onlook/db';
import { branches, frames } from '@onlook/db';

import type { Orchestrateur } from './orchestrateur';

export interface DepsRattachement {
    /** adresse de l'aperçu d'un atelier, ou null si l'atelier n'est pas configuré */
    urlApercu: (atelier: string) => string | null;
}

/** Atelier du projet, ou null s'il n'en a pas (et `rattacher` faux, ou atelier non configuré). */
export async function atelierDuProjet(
    db: DrizzleDb,
    projetId: string,
    rattacher: boolean,
    deps: DepsRattachement,
): Promise<string | null> {
    const [branche] = await db
        .select({ id: branches.id, sandboxId: branches.sandboxId })
        .from(branches)
        .where(eq(branches.projectId, projetId))
        .orderBy(desc(branches.isDefault), asc(branches.createdAt))
        .limit(1);
    if (!branche) return null;
    if (branche.sandboxId) return branche.sandboxId;
    if (!rattacher) return null;
    const url = deps.urlApercu(projetId);
    if (!url) return null;
    await db
        .update(branches)
        .set({ sandboxId: projetId })
        .where(and(eq(branches.id, branche.id), eq(branches.sandboxId, '')));
    await db
        .update(frames)
        .set({ url })
        .where(and(eq(frames.branchId, branche.id), eq(frames.url, '')));
    return projetId;
}

/**
 * Vue de l'orchestrateur par PROJET (MCP, tours) : chaque appel passe par l'atelier du projet. Le réveil (`dispatcher`)
 * rattache un atelier au projet qui n'en a pas ; la porte du compte est vérifiée avant, par l'appelant.
 */
export function atelierParProjet(db: DrizzleDb, o: Orchestrateur, deps: DepsRattachement) {
    return {
        async trouver(projet: string): Promise<string | null> {
            const cle = await atelierDuProjet(db, projet, false, deps);
            return cle ? o.trouver(cle) : null;
        },
        async session(projet: string) {
            const cle = await atelierDuProjet(db, projet, false, deps);
            if (!cle) throw new Error('atelier absent pour ce projet');
            return o.session(cle);
        },
        async dispatcher(projet: string) {
            const cle = await atelierDuProjet(db, projet, true, deps);
            if (!cle) throw new Error('atelier non configuré');
            return o.demarrer(cle);
        },
    };
}
