import { lireRequeteHub } from '@/lib/hub/hmac';
import { critereRecherche, reponseParAdresse } from '@/lib/hub/par-adresse';
import { users } from '@onlook/db';
import { db } from '@onlook/db/src/client';
import { eq, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const reponse = (corps: unknown, statut = 200) =>
    NextResponse.json(corps, { status: statut, headers: { 'Cache-Control': 'no-store' } });

/** Hub → Builder : quel espace (organisation Hub) Builder attribue à un compte. Lecture seule, signée v2. */
export async function GET(req: Request) {
    const r = await lireRequeteHub(req, db);
    if (!r.ok) return reponse({ error: r.raison }, r.raison === 'indisponible' ? 503 : 401);
    const critere = critereRecherche(new URL(req.url).searchParams);
    if (!critere) return reponse({ error: 'hub_user_id_ou_email_requis' }, 400);
    const [ligne] = await db
        .select({ id: users.id, email: users.email, orgs: users.orgs })
        .from(users)
        .where('hubUserId' in critere ? eq(users.id, critere.hubUserId) : sql`lower(${users.email}) = ${critere.email}`)
        .limit(1);
    return reponse(reponseParAdresse(ligne ?? null));
}
