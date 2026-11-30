import { lireRequeteHub } from '@/lib/hub/hmac';
import { supprimerTenant } from '@/lib/hub/tenants';
import { db } from '@onlook/db/src/client';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub → Builder : retire la copie du plan d'un tenant. Idempotent (un tenant absent répond supprime: false). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) {
        return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    }
    const { id } = await params;
    const res = await supprimerTenant(db, id);
    if (!res.ok) return reponse({ error: res.error }, res.statut);
    return reponse({ tenant_id: id, supprime: res.supprime });
}
