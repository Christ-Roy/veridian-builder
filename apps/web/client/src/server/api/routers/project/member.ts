import { TRPCError } from '@trpc/server';
import { fromDbUser, userProjects } from '@onlook/db';
import { ProjectRole } from '@onlook/models';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { verifyProjectAccess, verifyProjectOwner } from './helper';

export const memberRouter = createTRPCRouter({
    list: protectedProcedure
        .input(
            z.object({
                projectId: z.string(),
            }),
        )
        .query(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const members = await ctx.db.query.userProjects.findMany({
                where: eq(userProjects.projectId, input.projectId),
                with: {
                    user: true,
                },
            });
            // TODO: Fix this later
            return members.map((member) => ({
                role: member.role,
                user: fromDbUser({
                    id: member.user.id,
                    email: member.user.email,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    orgs: [],
                    dernierAcces: new Date(),

                    firstName: member.user.firstName ?? '',
                    lastName: member.user.lastName ?? '',
                    displayName: member.user.displayName ?? '',
                    avatarUrl: member.user.avatarUrl ?? '',
                    githubInstallationId: member.user.githubInstallationId ?? null,
                }),
            }));
        }),
    remove: protectedProcedure
        .input(z.object({ userId: z.string(), projectId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Removing yourself (leaving a project) or removing another member
            // both require the caller to already be a project member. This
            // does not yet distinguish by role (e.g. only owners removing
            // others) -- ProjectRole exists as data but no role-gated
            // authorization exists anywhere else in this router either, so
            // that's a separate product decision left to a follow-up.
            // 16/12 : tout membre pouvait retirer n'importe qui, propriétaire compris. Se retirer soi-même : membre du projet ;
            // retirer un autre : propriétaire seulement ; le propriétaire ne se retire jamais (le projet resterait sans lui).
            if (input.userId === ctx.user.id) {
                await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            } else {
                await verifyProjectOwner(ctx.db, ctx.user.id, input.projectId);
            }
            const [cible] = await ctx.db
                .select({ role: userProjects.role })
                .from(userProjects)
                .where(and(eq(userProjects.userId, input.userId), eq(userProjects.projectId, input.projectId)))
                .limit(1);
            if (cible?.role === ProjectRole.OWNER) {
                throw new TRPCError({ code: 'FORBIDDEN', message: 'Le propriétaire ne se retire pas du projet' });
            }
            await ctx.db
                .delete(userProjects)
                .where(
                    and(
                        eq(userProjects.userId, input.userId),
                        eq(userProjects.projectId, input.projectId),
                    ),
                );

            return true;
        }),
});
