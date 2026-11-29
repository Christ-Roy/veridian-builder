import { lireRequeteHub } from '@/lib/hub/hmac';
import { changerPlan } from '@/lib/hub/tenants';
import { estPlanHub, PLANS_HUB, SOURCES_PLAN } from '@/lib/plans';
import { db } from '@onlook/db/src/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const schema = z
    .object({
        tenant_id: z.string().min(1).max(255),
        plan: z.string(),
        plan_source: z.enum(SOURCES_PLAN).default('hub'),
    })
    .passthrough();

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub → Builder : pose le plan d'une organisation. Un plan offert (`grant_manual`) résiste à la facturation (409). */
export async function POST(req: Request) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) {
        return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    }
    const p = schema.safeParse(r.json);
    if (!p.success) return reponse({ error: 'invalid_payload' }, 400);
    if (!estPlanHub(p.data.plan)) return reponse({ error: 'unknown_plan', plans_supportes: PLANS_HUB }, 400);

    const res = await changerPlan(db, p.data.tenant_id, p.data.plan, p.data.plan_source);
    if (!res.ok) return reponse({ error: res.error }, res.statut);

    return reponse({
        tenant_id: p.data.tenant_id,
        plan: res.plan,
        previous_plan: res.previousPlan,
        applied_at: new Date().toISOString(),
    });
}
