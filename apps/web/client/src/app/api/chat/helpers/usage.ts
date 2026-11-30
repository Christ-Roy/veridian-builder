import { createClient as createTRPCClient } from '@/trpc/request-server';
import { sessionCourante } from '@/lib/auth/session';
import { limiteAtteinte } from '@/lib/plans';
import { UsageType, type Usage } from '@onlook/models';
import type { NextRequest } from 'next/server';

export const checkMessageLimit = async (req: NextRequest): Promise<{
    exceeded: boolean;
    usage: Usage;
}> => {
    const { api } = await createTRPCClient(req);
    const usage = await api.usage.get();

    const dailyUsage = usage.daily;
    const dailyExceeded = limiteAtteinte(dailyUsage.usageCount, dailyUsage.limitCount);
    if (dailyExceeded) {
        return {
            exceeded: true,
            usage: dailyUsage,
        };
    }

    const monthlyUsage = usage.monthly;
    const monthlyExceeded = limiteAtteinte(monthlyUsage.usageCount, monthlyUsage.limitCount);
    if (monthlyExceeded) {
        return {
            exceeded: true,
            usage: monthlyUsage,
        };
    }

    return {
        exceeded: false,
        usage: monthlyUsage,
    };
}

/** Utilisateur de la session de l'app (cookie + table sessions). */
export const getSessionUser = async (_request: NextRequest) => {
    return sessionCourante();
}

export const incrementUsage = async (req: NextRequest, traceId?: string): Promise<{
    usageRecordId: string | undefined,
} | null> => {
    try {
        const user = await getSessionUser(req);
        if (!user) {
            throw new Error('User not found');
        }
        const { api } = await createTRPCClient(req);
        const incrementRes = await api.usage.increment({
            type: UsageType.MESSAGE,
            traceId,
        });
        return {
            usageRecordId: incrementRes?.usageRecordId,
        };
    } catch (error) {
        console.error('Error in chat usage increment', error);
    }
    return null;
}

export const decrementUsage = async (
    req: NextRequest,
    usageRecord: {
        usageRecordId: string | undefined,
    } | null
): Promise<void> => {
    try {
        if (!usageRecord?.usageRecordId) {
            return;
        }
        const { api } = await createTRPCClient(req);
        await api.usage.revertIncrement({ usageRecordId: usageRecord.usageRecordId });
    } catch (error) {
        console.error('Error in chat usage decrement', error);
    }
}