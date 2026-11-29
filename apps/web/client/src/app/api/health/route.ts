import { db } from '@onlook/db/src/client';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** 200 si la base répond, 503 sinon. Réponse courte, sans détail d'infrastructure. */
export async function GET() {
    try {
        await db.execute(sql`select 1`);
        return NextResponse.json({ statut: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
    } catch {
        return NextResponse.json({ statut: 'indisponible' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
