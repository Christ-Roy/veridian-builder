/** Porte de l'atelier pour un utilisateur connecté : niveau lu dans la copie des plans du Hub (publication/plans.ts). */
import { and, eq, inArray } from 'drizzle-orm';

import type { DrizzleDb } from '@onlook/db';
import { branches, userProjects } from '@onlook/db';
import { droits, type NiveauPlan } from '@/lib/plans';
import { niveauDeUtilisateur } from '@/server/publication/plans';
import { atelierOuvert, refusAteliersSimultanes } from './porte';

type Utilisateur = { orgs: { id: string }[] };

export function niveauPour(db: DrizzleDb, utilisateur: Utilisateur): Promise<NiveauPlan> {
    return niveauDeUtilisateur(
        db,
        utilisateur.orgs.map((o) => o.id),
    );
}

export async function atelierOuvertPour(db: DrizzleDb, utilisateur: Utilisateur): Promise<boolean> {
    return atelierOuvert(await niveauPour(db, utilisateur));
}

/** Ateliers allumés (`vivants`, lus à Nomad) qui appartiennent à un projet de cet utilisateur. */
export async function ateliersAllumesDe(
    db: DrizzleDb,
    userId: string,
    vivants: readonly string[],
): Promise<string[]> {
    if (vivants.length === 0) return [];
    const lignes = await db
        .select({ atelier: branches.sandboxId })
        .from(branches)
        .innerJoin(userProjects, eq(userProjects.projectId, branches.projectId))
        .where(and(eq(userProjects.userId, userId), inArray(branches.sandboxId, [...vivants])));
    return [...new Set(lignes.map((l) => l.atelier))];
}

/**
 * Refus en clair d'allumer l'atelier `cle` pour ce compte, ou null : plan sans atelier, ou nombre d'ateliers allumés en
 * même temps atteint. `vivants` n'est lu (Nomad) que si le plan a une limite : un plan illimité ne coûte aucun appel.
 */
export async function refusOuvertureAtelier(
    db: DrizzleDb,
    utilisateur: Utilisateur & { id: string },
    cle: string,
    vivants: () => Promise<string[]>,
): Promise<string | null> {
    const niveau = await niveauPour(db, utilisateur);
    if (!atelierOuvert(niveau)) return "Votre plan n'inclut pas l'atelier.";
    if (droits(niveau).ateliersSimultanes < 0) return null;
    return refusAteliersSimultanes(niveau, await ateliersAllumesDe(db, utilisateur.id, await vivants()), cle);
}
