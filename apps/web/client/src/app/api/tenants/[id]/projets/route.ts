import { NextResponse } from 'next/server';
import { z } from 'zod';

import { db } from '@onlook/db/src/client';

import { lireRequeteHub } from '@/lib/hub/hmac';
import { projetPourEspace } from '@/lib/hub/tenants';
import { creerProjetPour } from '@/server/api/routers/project/project';
import { atelierOuvertPour, nouveauProjetVide } from '@/server/atelier';

export const dynamic = 'force-dynamic';

const schema = z
    .object({
        nom: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).optional(),
    })
    .strict();

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/**
 * Hub ou opérateur (HMAC v2) → Builder : un projet vide pour le propriétaire d'un espace (projets préremplis par
 * `builder-admin appliquer`). Même fonction que l'écran (creerProjetPour : plan, branche, canevas) ; rejouable par le nom.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) {
        return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    }
    const { id } = await params;
    if (!id || id.length > 255) return reponse({ error: 'invalid_tenant' }, 400);
    const p = schema.safeParse(r.json);
    if (!p.success) return reponse({ error: 'invalid_payload' }, 400);
    try {
        const res = await projetPourEspace(db, id, p.data, async (proprietaire) => {
            const atelier = nouveauProjetVide(await atelierOuvertPour(db, proprietaire));
            return creerProjetPour(db, proprietaire, {
                project: {
                    name: p.data.nom,
                    description: p.data.description ?? null,
                    tags: ['blank'],
                },
                sandboxId: atelier.sandboxId,
                sandboxUrl: atelier.previewUrl,
            });
        });
        if (!res.ok) return reponse({ error: res.error }, res.statut);
        return reponse(
            { tenant_id: id, projet: { id: res.id, nom: res.nom }, cree: res.cree },
            res.cree ? 201 : 200,
        );
    } catch (e) {
        const code =
            e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '';
        if (code === 'FORBIDDEN')
            return reponse(
                { error: 'limite_du_plan', message: e instanceof Error ? e.message : '' },
                403,
            );
        throw e;
    }
}
