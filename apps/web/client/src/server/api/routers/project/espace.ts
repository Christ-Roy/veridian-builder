import { and, eq, isNull } from 'drizzle-orm';

import type { DrizzleDb } from '@onlook/db';
import { projects, userProjects } from '@onlook/db';
import { ProjectRole } from '@onlook/models';

/**
 * Espace Hub d'un projet existant : posé à la première ouverture par son PROPRIÉTAIRE, depuis l'organisation de sa session
 * (même source que contexteIaDe : orgs[0]). Ne change jamais un espace déjà posé. Sans organisation : rien.
 */
export async function poserEspaceSiVide(
    db: DrizzleDb,
    utilisateur: { id: string; orgs: { id: string }[] },
    projetId: string,
    espaceActuel: string | null,
): Promise<void> {
    if (espaceActuel) return;
    const espace = utilisateur.orgs[0]?.id;
    if (!espace) return;
    const [lien] = await db
        .select({ role: userProjects.role })
        .from(userProjects)
        .where(and(eq(userProjects.userId, utilisateur.id), eq(userProjects.projectId, projetId)))
        .limit(1);
    if (lien?.role !== ProjectRole.OWNER) return;
    await db
        .update(projects)
        .set({ hubTenantId: espace })
        .where(and(eq(projects.id, projetId), isNull(projects.hubTenantId)));
}
