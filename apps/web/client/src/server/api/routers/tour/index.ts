import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { createTRPCRouter, protectedProcedure } from '@/server/api/trpc';
import {
    annulerTourPourProjet,
    fermerTourPourProjet,
    fichiersDuDernierTour,
    ouvrirTourPourProjet,
    tourEnCours,
} from '@/server/mcp/service';

const entree = z.object({ projectId: z.string().uuid() });

const refus = () =>
    new TRPCError({ code: 'FORBIDDEN', message: 'Projet inaccessible dans un espace Veridian.' });

/** Tours d'écriture de l'IA, gestes de l'utilisateur dans Builder (« Construire », annulation). Jamais appelés par l'IA. */
export const tourRouter = createTRPCRouter({
    ouvrir: protectedProcedure.input(entree).mutation(async ({ ctx, input }) => {
        const tour = await ouvrirTourPourProjet(ctx.db, ctx.user.id, input.projectId);
        if (!tour) throw refus();
        return { tourId: tour.id, expireLe: tour.expireLe };
    }),
    fermer: protectedProcedure.input(entree).mutation(async ({ ctx, input }) => {
        const nombre = await fermerTourPourProjet(ctx.db, ctx.user.id, input.projectId);
        if (nombre === null) throw refus();
        return { fermes: nombre };
    }),
    annuler: protectedProcedure.input(entree).mutation(async ({ ctx, input }) => {
        const r = await annulerTourPourProjet(ctx.db, ctx.user.id, input.projectId);
        if (r === null) throw refus();
        return { sha: r.sha };
    }),
    // `enCours` : la réponse se termine côté navigateur un peu avant la fermeture du tour (commit de fin) côté serveur ;
    // tant qu'un tour est ouvert, le récapitulatif attend et redemande (30/11 : il lisait le tour PRÉCÉDENT, 0 fichier).
    fichiers: protectedProcedure.input(entree).query(async ({ ctx, input }) => {
        const [fichiers, enCours] = await Promise.all([
            fichiersDuDernierTour(ctx.db, ctx.user.id, input.projectId),
            tourEnCours(ctx.db, ctx.user.id, input.projectId),
        ]);
        return { fichiers, enCours };
    }),
});
