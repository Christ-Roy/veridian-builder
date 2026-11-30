/**
 * Tenants venus du Hub : provisionnement (CONTRAT-HUB §5.1) et changement de plan (§5.2). Le Hub pose, Builder applique
 * et garde la copie. Aucune décision de plan ici hors du module lib/plans.ts.
 */
import { hubTenants } from '@onlook/db';
import { eq, inArray } from 'drizzle-orm';
import type { Base } from '@/lib/auth/session';
import { changementAutorise, niveauEffectif, type SourcePlan } from '@/lib/plans';

export type ErreurTenant = { ok: false; statut: number; error: string };

export async function provisionner(
    base: Base,
    e: { tenant_id: string; owner_email: string; plan: string },
    maintenant: Date = new Date(),
): Promise<{ ok: true; created: boolean; plan: string } | ErreurTenant> {
    const [existant] = await base.select().from(hubTenants).where(eq(hubTenants.hubTenantId, e.tenant_id)).limit(1);
    if (existant?.ownerEmail && existant.ownerEmail.toLowerCase() !== e.owner_email.toLowerCase()) {
        return { ok: false, statut: 409, error: 'owner_conflict' };
    }
    await base
        .insert(hubTenants)
        .values({ hubTenantId: e.tenant_id, ownerEmail: e.owner_email, plan: e.plan, planSource: 'hub', miseAJourAt: maintenant })
        .onConflictDoUpdate({
            target: hubTenants.hubTenantId,
            set: { ownerEmail: e.owner_email, plan: e.plan, planSource: 'hub', miseAJourAt: maintenant },
        });
    return { ok: true, created: existant === undefined, plan: e.plan };
}

export async function changerPlan(
    base: Base,
    tenantId: string,
    plan: string,
    source: SourcePlan,
    maintenant: Date = new Date(),
): Promise<{ ok: true; plan: string; previousPlan: string | null } | ErreurTenant> {
    const [existant] = await base.select().from(hubTenants).where(eq(hubTenants.hubTenantId, tenantId)).limit(1);
    if (existant && !changementAutorise(existant, source)) {
        return { ok: false, statut: 409, error: 'plan_immuable' };
    }
    await base
        .insert(hubTenants)
        .values({ hubTenantId: tenantId, plan, planSource: source, miseAJourAt: maintenant })
        .onConflictDoUpdate({ target: hubTenants.hubTenantId, set: { plan, planSource: source, miseAJourAt: maintenant } });
    return { ok: true, plan, previousPlan: existant?.plan ?? null };
}

/**
 * Le Hub retire un tenant (DELETE /api/tenants/:id). Builder efface sa copie du plan : les organisations retombent en
 * freemium. Les données de projet ne sont pas touchées ici (elles relèvent du cycle de vie décidé au Hub).
 */
export async function supprimerTenant(base: Base, tenantId: string): Promise<{ ok: true; supprime: boolean } | ErreurTenant> {
    const [existant] = await base.select().from(hubTenants).where(eq(hubTenants.hubTenantId, tenantId)).limit(1);
    if (!existant) return { ok: true, supprime: false };
    await base.delete(hubTenants).where(eq(hubTenants.hubTenantId, tenantId));
    return { ok: true, supprime: true };
}

/** Niveau effectif d'un utilisateur : le plus favorable de ses organisations Hub. Sans organisation, freemium. */
export async function niveauDesOrganisations(base: Base, orgIds: readonly string[]) {
    if (orgIds.length === 0) return niveauEffectif([]);
    const lignes = await base
        .select({ plan: hubTenants.plan })
        .from(hubTenants)
        .where(inArray(hubTenants.hubTenantId, [...orgIds]));
    return niveauEffectif(lignes.map((l) => l.plan));
}
