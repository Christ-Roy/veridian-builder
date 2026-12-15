/**
 * Pont entre les outils MCP de procédure (outils-procedures.ts) et le routeur tRPC de l'éditeur : la procédure est
 * APPELÉE (createCaller), jamais recopiée. Séparé pour que les tests des outils ne chargent ni la base ni le routeur.
 */
import type { z } from 'zod';

import { db } from '@onlook/db/src/client';

import type { SessionUser } from '@/lib/auth/session';
import { appRouter, createCaller } from '@/server/api/root';

type Procedure = { _def?: { inputs?: unknown[] } };

export async function appelerProcedure(
    chemin: string,
    user: SessionUser,
    entree: unknown,
): Promise<unknown> {
    const caller = createCaller({ db, user, headers: new Headers() }) as unknown as Record<
        string,
        unknown
    >;
    let cible: unknown = caller;
    for (const morceau of chemin.split('.')) cible = (cible as Record<string, unknown>)[morceau];
    if (typeof cible !== 'function') throw new Error(`procédure inconnue : ${chemin}`);
    return (cible as (x: unknown) => Promise<unknown>)(entree);
}

export function schemaProcedure(chemin: string): z.ZodType | undefined {
    const p = (appRouter._def.procedures as unknown as Record<string, Procedure>)[chemin];
    const entree = p?._def?.inputs?.[0];
    return entree && typeof entree === 'object' && 'safeParse' in entree
        ? (entree as z.ZodType)
        : undefined;
}
