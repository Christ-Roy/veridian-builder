import { env } from '@/env';
import { db } from '@onlook/db/src/client';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * 200 si la base répond, 503 sinon. Réponse courte, sans détail d'infrastructure ; `version` = commit servi (sha7 du
 * dépôt public), que la CI relit après chaque déploiement pour prouver ce qui est en ligne.
 */
export async function GET() {
    try {
        await db.execute(sql`select 1`);
        return NextResponse.json({ statut: 'ok', version: env.VERIDIAN_VERSION }, { headers: { 'Cache-Control': 'no-store' } });
    } catch {
        return NextResponse.json({ statut: 'indisponible', version: env.VERIDIAN_VERSION }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
