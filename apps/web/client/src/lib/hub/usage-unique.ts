import { signaturesVues } from '@onlook/db';
import { lt } from 'drizzle-orm';
import type { Base } from '@/lib/auth/session';

/**
 * Usage unique en base : vrai la première fois seulement, partagé entre instances et redémarrages. Une base injoignable
 * lève : on ne sait pas, donc on n'exécute pas.
 */
export async function premierPassage(base: Base, cle: string, memoireMs: number, maintenant: Date = new Date()): Promise<boolean> {
    await base.delete(signaturesVues).where(lt(signaturesVues.expireLe, maintenant));
    const lignes = await base
        .insert(signaturesVues)
        .values({ cle, expireLe: new Date(maintenant.getTime() + memoireMs) })
        .onConflictDoNothing()
        .returning({ cle: signaturesVues.cle });
    return lignes.length === 1;
}
