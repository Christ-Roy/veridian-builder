import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { DrizzleDb } from '@onlook/db';
import { DepotDrizzle } from '@/server/publication/depot';
import { verdictPublication } from '@/server/publication/plans';
import { ConstructeurAtelier, resolveurDemonDepuisEnv } from '@/server/publication/constructeur';
import { ErreurPublication, ServicePublication, type CodeErreurPublication } from '@/server/publication/service';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { atelierDuProjet } from '@/server/atelier/rattachement';
import { verifyProjectAccess } from '../project/helper';

/** Publication à nous : construction dans l'atelier, service par Builder (aucun hébergeur tiers). */
function servicePour(db: DrizzleDb): ServicePublication {
    return new ServicePublication({
        depot: new DepotDrizzle(db),
        // l'atelier de la branche par défaut, jamais rattaché ici (la publication suppose un projet déjà ouvert)
        constructeur: new ConstructeurAtelier(
            resolveurDemonDepuisEnv((projet) => atelierDuProjet(db, projet, false, { urlApercu: () => null })),
        ),
        domaine: process.env.SITES_DOMAINE,
    });
}

const CODES_TRPC: Record<CodeErreurPublication, TRPCError['code']> = {
    plan_insuffisant: 'FORBIDDEN',
    slug_invalide: 'BAD_REQUEST',
    slug_pris: 'CONFLICT',
    domaine_non_configure: 'INTERNAL_SERVER_ERROR',
    construction_echouee: 'INTERNAL_SERVER_ERROR',
    index_absent: 'BAD_REQUEST',
    pas_de_publication: 'BAD_REQUEST',
    pas_de_precedente: 'BAD_REQUEST',
    trop_gros: 'BAD_REQUEST',
    trop_de_fichiers: 'BAD_REQUEST',
    chemin_refuse: 'BAD_REQUEST',
    type_refuse: 'BAD_REQUEST',
    doublon: 'BAD_REQUEST',
    format: 'BAD_REQUEST',
    fichier_en_double: 'BAD_REQUEST',
};

/** Traduit une erreur de service en erreur tRPC ; le reste remonte tel quel. */
async function avecErreurs<T>(action: () => Promise<T>): Promise<T> {
    try {
        return await action();
    } catch (e) {
        if (e instanceof ErreurPublication) {
            throw new TRPCError({ code: CODES_TRPC[e.code], message: e.message });
        }
        throw e;
    }
}

export const publishRouter = createTRPCRouter({
    publier: protectedProcedure.input(z.object({
        projectId: z.string(),
        slug: z.string().trim().toLowerCase().min(2).max(63),
    })).mutation(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        const verdict = await verdictPublication(ctx.db, ctx.user, input.projectId);
        if (!verdict.autorise) {
            throw new TRPCError({ code: 'FORBIDDEN', message: verdict.raison ?? 'plan insuffisant' });
        }
        return avecErreurs(() => servicePour(ctx.db).publier({
            projetId: input.projectId,
            slug: input.slug,
            auteurId: ctx.user.id,
        }));
    }),
    etat: protectedProcedure.input(z.object({
        projectId: z.string(),
    })).query(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        return servicePour(ctx.db).etat(input.projectId);
    }),
    revenir: protectedProcedure.input(z.object({
        projectId: z.string(),
    })).mutation(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        return avecErreurs(() => servicePour(ctx.db).revenir(input.projectId));
    }),
    depublier: protectedProcedure.input(z.object({
        projectId: z.string(),
    })).mutation(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        return avecErreurs(() => servicePour(ctx.db).depublier(input.projectId));
    }),
});
