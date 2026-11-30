import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';

import type { DrizzleDb } from '@onlook/db';
import { ecrituresIa, hubTenants, projects, toursIa, userProjects, users } from '@onlook/db';

/**
 * Accès aux données pour les outils MCP : appartenance (projet, espace Hub) et tours d'écriture. Implémentation Drizzle ;
 * les outils ne voient que cette interface, les tests la remplacent par une version en mémoire.
 */

export interface ProjetMcp {
    id: string;
    nom: string;
    hubTenantId: string | null;
}

export interface TourMcp {
    id: string;
    commitDebut: string | null;
    expireLe: Date;
}

export interface Entrepot {
    /** L'espace est relié à Builder (ligne dans hub_tenants) ? */
    espaceRelie(tenantId: string): Promise<boolean>;
    /** L'utilisateur figure parmi les organisations de sa copie Hub (users.orgs) ? */
    estMembreEspace(sub: string, tenantId: string): Promise<boolean>;
    /** Projets dont l'utilisateur est membre. Avec un espace : seulement ceux relié à cet espace. */
    projetsDe(sub: string, tenantId?: string): Promise<ProjetMcp[]>;
    /** Projet si l'utilisateur en est membre, sinon null (même réponse pour absent et refusé). */
    projet(sub: string, projetId: string): Promise<ProjetMcp | null>;
    /** Tour ouvert (non fermé, non expiré) de ce propriétaire, sur ce projet et cet espace. */
    tourOuvert(
        sub: string,
        projetId: string,
        tenantId: string,
        maintenant: Date,
    ): Promise<TourMcp | null>;
    ouvrirTour(
        sub: string,
        projetId: string,
        tenantId: string,
        maintenant: Date,
        expireLe: Date,
    ): Promise<TourMcp>;
    /** Ferme les tours ouverts (non fermés) de ce propriétaire sur ce projet ; rend leurs identifiants. */
    fermerToursOuverts(sub: string, projetId: string, maintenant: Date): Promise<string[]>;
    fixerCommitDebut(tourId: string, sha: string): Promise<void>;
    fixerCommitFin(tourId: string, sha: string): Promise<void>;
    /** Dernier tour fermé du projet : base du diff (commit_debut..commit_fin) et de l'annulation. */
    dernierTourFerme(
        sub: string,
        projetId: string,
    ): Promise<{ id: string; commitDebut: string | null; commitFin: string | null } | null>;
    prolonger(tourId: string, expireLe: Date): Promise<void>;
    enregistrerEcriture(
        tourId: string,
        chemin: string,
        octets: number,
        maintenant: Date,
    ): Promise<void>;
    /** Pose l'espace d'un projet sans espace (première ouverture par le propriétaire). */
    poserEspaceSiVide(projetId: string, tenantId: string): Promise<void>;
}

export function entrepotDrizzle(db: DrizzleDb): Entrepot {
    return {
        async espaceRelie(tenantId) {
            const [ligne] = await db
                .select({ id: hubTenants.hubTenantId })
                .from(hubTenants)
                .where(eq(hubTenants.hubTenantId, tenantId))
                .limit(1);
            return ligne !== undefined;
        },
        async estMembreEspace(sub, tenantId) {
            const [u] = await db
                .select({ orgs: users.orgs })
                .from(users)
                .where(eq(users.id, sub))
                .limit(1);
            return (u?.orgs ?? []).some((o) => o.id === tenantId);
        },
        async projetsDe(sub, tenantId) {
            const conditions = [eq(userProjects.userId, sub)];
            if (tenantId !== undefined) conditions.push(eq(projects.hubTenantId, tenantId));
            return db
                .select({ id: projects.id, nom: projects.name, hubTenantId: projects.hubTenantId })
                .from(userProjects)
                .innerJoin(projects, eq(projects.id, userProjects.projectId))
                .where(and(...conditions));
        },
        async projet(sub, projetId) {
            const [ligne] = await db
                .select({ id: projects.id, nom: projects.name, hubTenantId: projects.hubTenantId })
                .from(userProjects)
                .innerJoin(projects, eq(projects.id, userProjects.projectId))
                .where(and(eq(userProjects.userId, sub), eq(projects.id, projetId)))
                .limit(1);
            return ligne ?? null;
        },
        async tourOuvert(sub, projetId, tenantId, maintenant) {
            const [t] = await db
                .select({
                    id: toursIa.id,
                    commitDebut: toursIa.commitDebut,
                    expireLe: toursIa.expireLe,
                })
                .from(toursIa)
                .where(
                    and(
                        eq(toursIa.userId, sub),
                        eq(toursIa.projetId, projetId),
                        eq(toursIa.hubTenantId, tenantId),
                        isNull(toursIa.fermeLe),
                        gt(toursIa.expireLe, maintenant),
                    ),
                )
                .orderBy(desc(toursIa.ouvertLe))
                .limit(1);
            return t ?? null;
        },
        async ouvrirTour(sub, projetId, tenantId, maintenant, expireLe) {
            const [t] = await db
                .insert(toursIa)
                .values({
                    userId: sub,
                    projetId,
                    hubTenantId: tenantId,
                    ouvertLe: maintenant,
                    expireLe,
                })
                .returning({
                    id: toursIa.id,
                    commitDebut: toursIa.commitDebut,
                    expireLe: toursIa.expireLe,
                });
            if (!t) throw new Error('tour_non_cree');
            return t;
        },
        async fermerToursOuverts(sub, projetId, maintenant) {
            const lignes = await db
                .update(toursIa)
                .set({ fermeLe: maintenant })
                .where(
                    and(
                        eq(toursIa.userId, sub),
                        eq(toursIa.projetId, projetId),
                        isNull(toursIa.fermeLe),
                    ),
                )
                .returning({ id: toursIa.id });
            return lignes.map((l) => l.id);
        },
        async fixerCommitDebut(tourId, sha) {
            await db.update(toursIa).set({ commitDebut: sha }).where(eq(toursIa.id, tourId));
        },
        async fixerCommitFin(tourId, sha) {
            await db.update(toursIa).set({ commitFin: sha }).where(eq(toursIa.id, tourId));
        },
        async dernierTourFerme(sub, projetId) {
            const [t] = await db
                .select({
                    id: toursIa.id,
                    commitDebut: toursIa.commitDebut,
                    commitFin: toursIa.commitFin,
                })
                .from(toursIa)
                .where(
                    and(
                        eq(toursIa.userId, sub),
                        eq(toursIa.projetId, projetId),
                        sql`${toursIa.fermeLe} is not null`,
                    ),
                )
                .orderBy(desc(toursIa.ouvertLe))
                .limit(1);
            return t ?? null;
        },
        async prolonger(tourId, expireLe) {
            await db.update(toursIa).set({ expireLe }).where(eq(toursIa.id, tourId));
        },
        async enregistrerEcriture(tourId, chemin, octets, maintenant) {
            await db.insert(ecrituresIa).values({ tourId, chemin, octets, ecritLe: maintenant });
        },
        async poserEspaceSiVide(projetId, tenantId) {
            await db
                .update(projects)
                .set({ hubTenantId: tenantId })
                .where(and(eq(projects.id, projetId), isNull(projects.hubTenantId)));
        },
    };
}
