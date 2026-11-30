import { usageRecords } from '@onlook/db';
import { UsageType, type UsageResult } from '@onlook/models';
import { sub } from 'date-fns/sub';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { getPlan } from '@/server/plans/limites';
import { createTRPCRouter, protectedProcedure } from '../../trpc';

// Compteur de messages IA : une ligne par message, comptée sur la fenêtre glissante du jour et du mois.
// Les limites viennent du plan local (server/plans/limites.ts), plus de crédits ni de facturation.
export const usageRouter = createTRPCRouter({
    get: protectedProcedure.query(async ({ ctx }): Promise<UsageResult> => {
        const now = new Date();
        return ctx.db.transaction(async (tx) => getUsage(tx, ctx.user.id, now, getPlan(ctx.user)));
    }),

    increment: protectedProcedure.input(z.object({
        type: z.enum(UsageType),
        traceId: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
        const [usageRecord] = await ctx.db.insert(usageRecords).values({
            userId: ctx.user.id,
            type: input.type,
            timestamp: new Date(),
            traceId: input.traceId,
        }).onConflictDoNothing().returning({ id: usageRecords.id });

        return { usageRecordId: usageRecord?.id };
    }),

    revertIncrement: protectedProcedure.input(z.object({
        usageRecordId: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
        if (input.usageRecordId) {
            await ctx.db.delete(usageRecords).where(and(
                eq(usageRecords.id, input.usageRecordId),
                eq(usageRecords.userId, ctx.user.id),
            ));
        }
        return { usageRecordId: input.usageRecordId };
    }),
});

export const getUsage = async (
    tx: PgTransaction<any, any, any>,
    userId: string,
    now: Date,
    plan: ReturnType<typeof getPlan>,
): Promise<UsageResult> => {
    const jour = await compterDepuis(tx, userId, sub(now, { days: 1 }), now);
    const mois = await compterDepuis(tx, userId, sub(now, { months: 1 }), now);

    return {
        daily: {
            period: 'day',
            usageCount: jour,
            limitCount: plan.limites.messagesParJour,
        },
        monthly: {
            period: 'month',
            usageCount: mois,
            limitCount: plan.limites.messagesParMois,
        },
    };
};

async function compterDepuis(
    tx: PgTransaction<any, any, any>,
    userId: string,
    debut: Date,
    fin: Date,
): Promise<number> {
    const [resultat] = await tx
        .select({ count: sql<number>`count(*)` })
        .from(usageRecords)
        .where(and(
            eq(usageRecords.userId, userId),
            gte(usageRecords.timestamp, debut),
            lt(usageRecords.timestamp, fin),
        ));
    return Number(resultat?.count ?? 0);
}
