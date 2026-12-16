import { NextResponse } from 'next/server';
import { z } from 'zod';

import { db } from '@onlook/db/src/client';

import { env } from '@/env';
import { lireRequeteHub } from '@/lib/hub/hmac';
import { provisionner } from '@/lib/hub/tenants';
import { estPlanHub, PLANS_HUB } from '@/lib/plans';

export const dynamic = 'force-dynamic';

const schema = z
    .object({
        tenant_id: z.string().trim().min(1).max(255),
        owner_email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
        workspace_name: z.string().max(200).optional(),
        plan: z.string().default('free'),
        metadata: z.object({ hub_user_id: z.string().optional() }).passthrough().optional(),
    })
    .passthrough();

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub → Builder : crée ou confirme l'organisation et son plan. Idempotent (même `tenant_id` + même propriétaire). */
export async function POST(req: Request) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) {
        return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    }
    const p = schema.safeParse(r.json);
    if (!p.success) return reponse({ error: 'invalid_payload' }, 400);
    if (!estPlanHub(p.data.plan))
        return reponse({ error: 'unknown_plan', plans_supportes: PLANS_HUB }, 400);

    const hubUserId = p.data.metadata?.hub_user_id;
    if (hubUserId !== undefined && !/^[0-9a-f-]{36}$/i.test(hubUserId))
        return reponse({ error: 'invalid_payload' }, 400);
    const res = await provisionner(db, {
        tenant_id: p.data.tenant_id,
        owner_email: p.data.owner_email,
        plan: p.data.plan,
        ...(hubUserId
            ? { hub_user_id: hubUserId.toLowerCase(), workspace_name: p.data.workspace_name }
            : {}),
    });
    if (!res.ok) return reponse({ error: res.error }, res.statut);

    return reponse({
        tenant_id: p.data.tenant_id,
        workspace_id: p.data.tenant_id,
        owner_email: p.data.owner_email,
        plan: res.plan,
        created: res.created,
        ...(res.proprietaire ? { proprietaire: res.proprietaire } : {}),
        login_url: `${env.APP_URL}/`,
    });
}
