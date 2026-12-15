import { NextResponse } from 'next/server';

import { db } from '@onlook/db/src/client';

import { lireRequeteHub } from '@/lib/hub/hmac';
import { etatTenant } from '@/lib/hub/tenants';

export const dynamic = 'force-dynamic';

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub ou opérateur (HMAC v2) → Builder : état d'un espace (plan, projets, sites publiés, boutiques). Lecture seule. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) {
        return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    }
    const { id } = await params;
    if (!id || id.length > 255) return reponse({ error: 'invalid_tenant' }, 400);
    return reponse(await etatTenant(db, id));
}
