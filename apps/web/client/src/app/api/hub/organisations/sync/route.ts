import { NextResponse } from 'next/server';

import { db } from '@onlook/db/src/client';

import { lireRequeteHub } from '@/lib/hub/hmac';
import { appliquerDocument, schemaDocument, versionServie } from '@/lib/hub/organisation';

export const dynamic = 'force-dynamic';

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub → Builder (HMAC v2) : le document d'une organisation qui coche Builder (lib/hub/organisation.ts). */
export async function POST(req: Request) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    const p = schemaDocument.safeParse(r.json);
    if (!p.success) {
        return reponse(
            {
                error: 'invalid_payload',
                detail: p.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`),
            },
            400,
        );
    }
    const x = await appliquerDocument(db, p.data);
    return reponse(x.corps, x.statut);
}

/** GET ?hub_tenant_id= : la version servie, pour que le Hub dise « appliqué » et pas « envoyé ». */
export async function GET(req: Request) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    const v = await versionServie(db, new URL(req.url).searchParams.get('hub_tenant_id') ?? '');
    if (v === null) return reponse({ error: 'tenant_not_linked' }, 404);
    return reponse({ version: v });
}
