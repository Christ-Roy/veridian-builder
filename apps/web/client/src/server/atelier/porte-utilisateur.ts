/** Porte de l'atelier pour un utilisateur connecté : niveau lu dans la copie des plans du Hub (publication/plans.ts). */
import type { DrizzleDb } from '@onlook/db';
import { niveauDeUtilisateur } from '@/server/publication/plans';
import { atelierOuvert } from './porte';

export async function atelierOuvertPour(
    db: DrizzleDb,
    utilisateur: { email?: string | null; orgs: { id: string }[] },
): Promise<boolean> {
    const niveau = await niveauDeUtilisateur(
        db,
        utilisateur.orgs.map((o) => o.id),
    );
    return atelierOuvert(niveau, utilisateur.email ?? undefined, process.env.ATELIER_COMPTES_AUTORISES);
}
