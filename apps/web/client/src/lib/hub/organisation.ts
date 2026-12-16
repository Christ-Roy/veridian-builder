/**
 * Document d'organisation du Hub (CONTRAT-HUB, lib/organisations/emission.ts du Hub) : POST /api/hub/organisations/sync quand
 * une organisation coche Builder, puis GET ?hub_tenant_id= pour relire la version SERVIE (« appliqué » veut dire relu).
 * Même contrat qu'Academy. Builder garde : la version, le nom et le type de l'organisation ; ses membres à l'adresse prouvée
 * entrent dans la copie locale des comptes (users.orgs), sans jamais retirer une organisation (le retrait a sa route).
 */
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { OrgCopie } from '@onlook/db';
import { hubTenants, users } from '@onlook/db';

import type { Base } from '@/lib/auth/session';

const idHub = z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f-]{36}$/);

export const schemaDocument = z.object({
    hub_tenant_id: z.string().trim().min(1).max(255),
    version: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    nom: z.string().trim().max(200).nullish(),
    type: z.enum(['individuel', 'organisation']).optional(),
    membres: z
        .array(
            z.object({
                hub_user_id: idHub,
                email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
                email_proven: z.boolean(),
                name: z.string().trim().max(200).nullish(),
                role: z.enum(['owner', 'admin', 'member']),
                joined_at: z.coerce.date().optional(),
            }),
        )
        .max(2000)
        .optional(),
});

export type DocumentOrganisation = z.infer<typeof schemaDocument>;

export async function appliquerDocument(
    base: Base,
    d: DocumentOrganisation,
    maintenant: Date = new Date(),
): Promise<{ statut: number; corps: Record<string, unknown> }> {
    return base.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`org:${d.hub_tenant_id}`}))`);
        const [t] = await tx
            .select()
            .from(hubTenants)
            .where(eq(hubTenants.hubTenantId, d.hub_tenant_id))
            .limit(1);
        if (!t) return { statut: 404, corps: { error: 'tenant_not_linked' } };
        if (d.version <= t.hubVersion) {
            return {
                statut: 200,
                corps: {
                    applied: false,
                    reason: d.version === t.hubVersion ? 'unchanged' : 'stale',
                },
            };
        }
        await tx
            .update(hubTenants)
            .set({
                hubVersion: d.version,
                nom: d.nom ?? t.nom,
                type: d.type ?? t.type,
                miseAJourAt: maintenant,
            })
            .where(eq(hubTenants.hubTenantId, d.hub_tenant_id));
        const nom = d.nom ?? t.nom ?? '';
        const ecartes: { hub_user_id: string; raison: string }[] = [];
        let ajoutes = 0;
        for (const m of d.membres ?? []) {
            if (!m.email_proven) {
                ecartes.push({ hub_user_id: m.hub_user_id, raison: 'email_not_proven' });
                continue;
            }
            // Rôle porté seulement pour le propriétaire, comme dans le jeton OIDC (organisations.ts).
            const org: OrgCopie = {
                id: d.hub_tenant_id,
                nom,
                ...(m.role === 'owner' ? { role: 'owner' } : {}),
            };
            const [u] = await tx
                .select({ id: users.id, orgs: users.orgs })
                .from(users)
                .where(eq(users.id, m.hub_user_id))
                .limit(1);
            if (!u) {
                const [autre] = await tx
                    .select({ id: users.id })
                    .from(users)
                    .where(sql`lower(${users.email}) = ${m.email}`)
                    .limit(1);
                if (autre) {
                    ecartes.push({ hub_user_id: m.hub_user_id, raison: 'hub_user_conflict' });
                    continue;
                }
                await tx.insert(users).values({
                    id: m.hub_user_id,
                    email: m.email,
                    displayName: m.name ?? null,
                    orgs: [org],
                    createdAt: maintenant,
                    updatedAt: maintenant,
                });
                ajoutes += 1;
                continue;
            }
            if (u.orgs.some((o) => o.id === d.hub_tenant_id)) continue;
            const orgs = org.role === 'owner' ? [org, ...u.orgs] : [...u.orgs, org];
            await tx.update(users).set({ orgs, updatedAt: maintenant }).where(eq(users.id, u.id));
            ajoutes += 1;
        }
        return {
            statut: 200,
            corps: { applied: true, membres_ajoutes: ajoutes, membres_ecartes: ecartes },
        };
    });
}

/** Version servie, relue en base (le Hub ne dit « appliqué » qu'après cette relecture). */
export async function versionServie(base: Base, hubTenantId: string): Promise<number | null> {
    const [t] = await base
        .select({ v: hubTenants.hubVersion })
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, hubTenantId))
        .limit(1);
    return t ? t.v : null;
}
