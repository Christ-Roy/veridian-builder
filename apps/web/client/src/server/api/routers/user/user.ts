import { fromDbUser, users } from '@onlook/db';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { userSettingsRouter } from './user-settings';

/**
 * Identité : un utilisateur se crée, se modifie et se supprime au Hub (CONTRAT-HUB §3.8). Ici, on lit la copie locale
 * alimentée au callback OIDC. Aucune création, aucune suppression.
 */
export const userRouter = createTRPCRouter({
    get: protectedProcedure.query(async ({ ctx }) => {
        const user = await ctx.db.query.users.findFirst({
            where: eq(users.id, ctx.user.id),
        });
        return user ? fromDbUser(user) : null;
    }),
    getById: protectedProcedure.input(z.string()).query(async ({ ctx, input }) => {
        // A user may only look themselves up by id (this returns PII + the full
        // project list). `get` is the normal self path; guarding here closes the
        // cross-user read while keeping the endpoint's self-lookup behavior.
        if (input !== ctx.user.id) {
            throw new Error('Unauthorized or not found');
        }
        const user = await ctx.db.query.users.findFirst({
            where: eq(users.id, input),
            with: {
                userProjects: {
                    with: {
                        project: true,
                    },
                },
            },
        });
        return user;
    }),
    settings: userSettingsRouter,
    delete: protectedProcedure.mutation(async () => {
        throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'La suppression de compte se fait au Hub Veridian.',
        });
    }),
});
