/**
 * Tenants venus du Hub : provisionnement (CONTRAT-HUB §5.1) et changement de plan (§5.2). Le Hub pose, Builder applique
 * et garde la copie. Aucune décision de plan ici hors du module lib/plans.ts.
 */
import { count, eq, inArray, sql } from 'drizzle-orm';

import { boutiques, hubTenants, projects, publications, users } from '@onlook/db';

import type { Base } from '@/lib/auth/session';
import type { SourcePlan } from '@/lib/plans';
import { changementAutorise, niveauEffectif } from '@/lib/plans';

export type ErreurTenant = { ok: false; statut: number; error: string };

export async function provisionner(
    base: Base,
    e: {
        tenant_id: string;
        owner_email: string;
        plan: string;
        hub_user_id?: string;
        workspace_name?: string;
    },
    maintenant: Date = new Date(),
): Promise<
    | {
          ok: true;
          created: boolean;
          plan: string;
          proprietaire?: 'copie_creee' | 'org_ajoutee' | 'deja';
      }
    | ErreurTenant
> {
    const [existant] = await base
        .select()
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, e.tenant_id))
        .limit(1);
    if (existant?.ownerEmail && existant.ownerEmail.toLowerCase() !== e.owner_email.toLowerCase()) {
        return { ok: false, statut: 409, error: 'owner_conflict' };
    }
    await base
        .insert(hubTenants)
        .values({
            hubTenantId: e.tenant_id,
            ownerEmail: e.owner_email,
            plan: e.plan,
            planSource: 'hub',
            miseAJourAt: maintenant,
        })
        .onConflictDoUpdate({
            target: hubTenants.hubTenantId,
            set: {
                ownerEmail: e.owner_email,
                plan: e.plan,
                planSource: 'hub',
                miseAJourAt: maintenant,
            },
        });
    const proprietaire = e.hub_user_id ? await copieProprietaire(base, e, maintenant) : undefined;
    return {
        ok: true,
        created: existant === undefined,
        plan: e.plan,
        ...(proprietaire ? { proprietaire } : {}),
    };
}

/**
 * Copie locale du propriétaire, alimentée par le Hub (CLAUDE.md de la plateforme : « les tables users locales restent comme
 * copies alimentées par le Hub ») : sans elle, un projet ne peut pas être créé pour l'organisation avant la première
 * connexion du propriétaire (`builder-admin appliquer`, projets préremplis). Le callback OIDC la réécrit ensuite (source
 * de vérité des organisations) ; ici, on n'ajoute que CETTE organisation, jamais on n'en retire une.
 */
async function copieProprietaire(
    base: Base,
    e: { tenant_id: string; owner_email: string; hub_user_id?: string; workspace_name?: string },
    maintenant: Date,
): Promise<'copie_creee' | 'org_ajoutee' | 'deja'> {
    const id = e.hub_user_id!;
    const org = { id: e.tenant_id, nom: e.workspace_name ?? '', role: 'owner' };
    const [u] = await base
        .select({ id: users.id, orgs: users.orgs })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
    if (!u) {
        await base.insert(users).values({
            id,
            email: e.owner_email,
            orgs: [org],
            createdAt: maintenant,
            updatedAt: maintenant,
        });
        return 'copie_creee';
    }
    if (u.orgs.some((o) => o.id === e.tenant_id)) return 'deja';
    await base
        .update(users)
        .set({ orgs: [org, ...u.orgs], updatedAt: maintenant })
        .where(eq(users.id, id));
    return 'org_ajoutee';
}

export async function changerPlan(
    base: Base,
    tenantId: string,
    plan: string,
    source: SourcePlan,
    maintenant: Date = new Date(),
): Promise<{ ok: true; plan: string; previousPlan: string | null } | ErreurTenant> {
    const [existant] = await base
        .select()
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, tenantId))
        .limit(1);
    if (existant && !changementAutorise(existant, source)) {
        return { ok: false, statut: 409, error: 'plan_immuable' };
    }
    await base
        .insert(hubTenants)
        .values({ hubTenantId: tenantId, plan, planSource: source, miseAJourAt: maintenant })
        .onConflictDoUpdate({
            target: hubTenants.hubTenantId,
            set: { plan, planSource: source, miseAJourAt: maintenant },
        });
    return { ok: true, plan, previousPlan: existant?.plan ?? null };
}

/**
 * Le Hub retire un tenant (DELETE /api/tenants/:id). Builder efface sa copie du plan : les organisations retombent en
 * freemium. Les données de projet ne sont pas touchées ici (elles relèvent du cycle de vie décidé au Hub).
 */
export async function supprimerTenant(
    base: Base,
    tenantId: string,
): Promise<{ ok: true; supprime: boolean } | ErreurTenant> {
    const [existant] = await base
        .select()
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, tenantId))
        .limit(1);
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

/**
 * État d'un espace pour l'opérateur (GET /api/tenants/:id/status, `builder-admin espace:etat`, `appliquer`) : copie du
 * plan, projets rattachés à l'espace, sites publiés et boutiques reliées. Aucune donnée de contenu, aucune adresse.
 */
export async function etatTenant(base: Base, tenantId: string) {
    const [t] = await base
        .select()
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, tenantId))
        .limit(1);
    const [p] = await base
        .select({ n: count() })
        .from(projects)
        .where(eq(projects.hubTenantId, tenantId));
    const sites = await base
        .select({
            slug: publications.slug,
            projet: publications.projetId,
            etat: publications.etat,
            version: publications.version,
        })
        .from(publications)
        .innerJoin(projects, eq(projects.id, publications.projetId))
        .where(eq(projects.hubTenantId, tenantId));
    const [b] = await base
        .select({ n: count() })
        .from(boutiques)
        .innerJoin(projects, eq(projects.id, boutiques.projetId))
        .where(eq(projects.hubTenantId, tenantId));
    const liste = await base
        .select({ id: projects.id, nom: projects.name })
        .from(projects)
        .where(eq(projects.hubTenantId, tenantId));
    const proprietaire = t?.ownerEmail ? await proprietaireDe(base, tenantId, t.ownerEmail) : null;
    return {
        tenant_id: tenantId,
        relie: t !== undefined,
        proprietaire_connu: proprietaire !== null,
        plan: t?.plan ?? null,
        plan_source: t?.planSource ?? null,
        niveau: niveauEffectif(t ? [t.plan] : []),
        mis_a_jour: t?.miseAJourAt?.toISOString() ?? null,
        projets: Number(p?.n ?? 0),
        liste_projets: liste,
        sites: sites.map((s) => ({
            slug: s.slug,
            projet: s.projet,
            etat: s.etat,
            version: s.version,
        })),
        boutiques_reliees: Number(b?.n ?? 0),
    };
}

/** Le propriétaire d'un espace, tel que Builder le connaît (copie locale, membre de cet espace), ou null. */
export async function proprietaireDe(base: Base, tenantId: string, ownerEmail: string) {
    const lignes = await base
        .select({ id: users.id, email: users.email, orgs: users.orgs })
        .from(users)
        .where(sql`lower(${users.email}) = ${ownerEmail.toLowerCase()}`);
    const u = lignes.find((l) => l.orgs.some((o) => o.id === tenantId));
    return u
        ? {
              id: u.id,
              email: u.email,
              orgs: [
                  ...u.orgs.filter((o) => o.id === tenantId),
                  ...u.orgs.filter((o) => o.id !== tenantId),
              ],
          }
        : null;
}

/**
 * Projet pour un espace, côté opérateur (POST /api/tenants/:id/projets) : créé pour le propriétaire, dans CET espace,
 * par la même fonction que l'écran (`creer`, injectée : creerProjetPour). Un projet du même nom existe déjà : rendu tel
 * quel (rejouable). Propriétaire jamais entré ni provisionné avec son hub_user_id : 409 proprietaire_inconnu.
 */
export async function projetPourEspace(
    base: Base,
    tenantId: string,
    entree: { nom: string; description?: string },
    creer: (proprietaire: {
        id: string;
        email: string;
        orgs: { id: string }[];
    }) => Promise<{ id: string; name: string }>,
): Promise<{ ok: true; cree: boolean; id: string; nom: string } | ErreurTenant> {
    const [t] = await base
        .select()
        .from(hubTenants)
        .where(eq(hubTenants.hubTenantId, tenantId))
        .limit(1);
    if (!t) return { ok: false, statut: 404, error: 'tenant_inconnu' };
    const [existant] = await base
        .select({ id: projects.id, nom: projects.name })
        .from(projects)
        .where(sql`${projects.hubTenantId} = ${tenantId} and ${projects.name} = ${entree.nom}`)
        .limit(1);
    if (existant) return { ok: true, cree: false, id: existant.id, nom: existant.nom };
    const proprietaire = t.ownerEmail ? await proprietaireDe(base, tenantId, t.ownerEmail) : null;
    if (!proprietaire) return { ok: false, statut: 409, error: 'proprietaire_inconnu' };
    const p = await creer(proprietaire);
    return { ok: true, cree: true, id: p.id, nom: p.name };
}
