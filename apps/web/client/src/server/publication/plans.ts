import { hubTenants, publications, type DrizzleDb } from '@onlook/db';
import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { depasse, niveauEffectif, PLANS, type NiveauPlan } from '@/lib/plans';

export interface VerdictPublication {
    autorise: boolean;
    raison?: string;
}

/** Plan effectif : le plus haut des organisations de l'utilisateur, lu dans la copie des plans du Hub. */
export async function niveauDeUtilisateur(db: DrizzleDb, orgIds: string[]): Promise<NiveauPlan> {
    if (orgIds.length === 0) return niveauEffectif([]);
    const lignes = await db
        .select({ plan: hubTenants.plan })
        .from(hubTenants)
        .where(inArray(hubTenants.hubTenantId, orgIds));
    return niveauEffectif(lignes.map((l) => l.plan));
}

/**
 * Droit de publier un projet (lib/plans.ts fait foi). Republier un projet déjà publié ne consomme pas de site ;
 * un nouveau site est refusé quand l'auteur a atteint sa limite de sites publiés.
 */
export async function verdictPublication(
    db: DrizzleDb,
    utilisateur: { id: string; orgs: { id: string }[] },
    projetId: string,
): Promise<VerdictPublication> {
    const niveau = await niveauDeUtilisateur(db, utilisateur.orgs.map((o) => o.id));
    const [dejaPublie] = await db
        .select({ id: publications.id })
        .from(publications)
        .where(eq(publications.projetId, projetId))
        .limit(1);
    if (dejaPublie) return { autorise: true };

    const [ligne] = await db
        .select({ total: count() })
        .from(publications)
        .where(and(eq(publications.auteurId, utilisateur.id), ne(publications.etat, 'depubliee')));
    if (depasse(niveau, 'sitesPublies', Number(ligne?.total ?? 0))) {
        return {
            autorise: false,
            raison: `Limite de ${PLANS[niveau].sitesPublies} site publié atteinte pour le plan ${niveau}`,
        };
    }
    return { autorise: true };
}
