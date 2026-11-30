"use server";

import { sessionCourante } from '@/lib/auth/session';
import { db } from '@onlook/db/src/client';
import { createHydrationHelpers } from '@trpc/react-query/rsc';
import type { NextRequest } from 'next/server';
import { cache } from 'react';
import { createCaller, type AppRouter } from '~/server/api/root';
import { createQueryClient } from './query-client';

export const createTRPCContext = async (_req: NextRequest, opts: { headers: Headers }) => {
    const user = await sessionCourante();
    return {
        db,
        user,
        ...opts,
    };
};

const createContext = async (req: NextRequest) => {
    return createTRPCContext(
        req,
        { headers: req.headers },
    );
};


const getQueryClient = cache(createQueryClient);

/**
 * Used for API routes without using next headers lib
 */
export const createClient = async (req: NextRequest) => {
    const context = await createContext(req);
    const caller = createCaller(context);

    const { trpc: api, HydrateClient } = createHydrationHelpers<AppRouter>(
        caller,
        getQueryClient,
    );

    return { api, HydrateClient };
}
