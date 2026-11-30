/**
 * Serveur MCP de Builder, derrière la porte du Hub (CONTRAT-MCP). Transport Streamable HTTP, réponse JSON seulement.
 * Le pipeline (jeton ≤ 300 s réutilisable pendant sa vie, espace exigé par les outils, débit, protocole) est dans server/mcp/passerelle.ts.
 * Émetteur, audience et adresse JWKS : valeurs publiques par défaut dans env.ts.
 */
import type { JWTVerifyGetKey } from 'jose';
import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { createRemoteJWKSet } from 'jose';

import { users } from '@onlook/db';
import { db } from '@onlook/db/src/client';

import { env } from '@/env';
import { RegistreJti } from '@/lib/mcp-app/jeton';
import { LimiteDebit } from '@/lib/mcp-app/limite';
import { droits } from '@/lib/plans';
import { niveauPour, orchestrateurDepuisEnv, refusOuvertureAtelier, urlApercu } from '@/server/atelier';
import { atelierDuProjet, atelierParProjet } from '@/server/atelier/rattachement';
import { entrepotDrizzle } from '@/server/mcp/entrepot';
import { CORPS_MAX_OCTETS } from '@/server/mcp/limites';
import { creerOutils } from '@/server/mcp/outils';
import { traiterAppel } from '@/server/mcp/passerelle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const APPELS_PAR_MINUTE = 120;
// Questions de l'utilisateur (claim `tour` du Hub) qui ont déjà ouvert un tour Builder : retenues 24 h, pour qu'une
// question dont le tour a expiré n'en rouvre jamais un.
const approbations = new RegistreJti(Date.now, 24 * 3600_000);
const limite = new LimiteDebit({ capacite: APPELS_PAR_MINUTE, fenetreMs: 60_000 });
let cles: JWTVerifyGetKey | null = null;

async function compte(sub: string): Promise<{ orgs: { id: string }[] } | null> {
    const [u] = await db.select({ orgs: users.orgs }).from(users).where(eq(users.id, sub)).limit(1);
    return u ?? null;
}

function jwks(): JWTVerifyGetKey {
    if (!cles) {
        cles = createRemoteJWKSet(new URL(env.MCP_HUB_JWKS_URL), {
            cacheMaxAge: 10 * 60 * 1000,
            timeoutDuration: 5000,
        });
    }
    return cles;
}

export async function POST(req: Request) {
    const taille = Number(req.headers.get('content-length') ?? '0');
    if (taille > CORPS_MAX_OCTETS)
        return NextResponse.json({ error: 'corps_trop_grand' }, { status: 413 });
    const texte = await req.text();
    if (texte.length > CORPS_MAX_OCTETS)
        return NextResponse.json({ error: 'corps_trop_grand' }, { status: 413 });

    const orchestrateur = orchestrateurDepuisEnv();
    // Atelier par PROJET : celui de la branche par défaut (le même que l'éditeur), rattaché au réveil s'il manque.
    const atelier = orchestrateur ? atelierParProjet(db, orchestrateur, { urlApercu }) : null;
    const res = await traiterAppel(
        {
            authorization: req.headers.get('authorization'),
            appel: req.headers.get('x-veridian-mcp-appel'),
            texte,
        },
        {
            issuer: env.MCP_ISSUER,
            audience: env.MCP_AUDIENCE,
            cles: jwks(),
            limite,
            utilisateurConnu: async (sub) => {
                const [u] = await db
                    .select({ id: users.id })
                    .from(users)
                    .where(eq(users.id, sub))
                    .limit(1);
                return u !== undefined;
            },
            mcpPermis: async (sub) => {
                const u = await compte(sub);
                return u ? droits(await niveauPour(db, u)).integrations.mcp : false;
            },
            outils: (contexte) =>
                creerOutils({
                    approbations,
                    entrepot: entrepotDrizzle(db),
                    atelier,
                    f: fetch,
                    maintenant: () => new Date(),
                    dispatcher: atelier ? (projet) => atelier.dispatcher(projet) : undefined,
                    refusAtelier: async (sub, projet) => {
                        const u = await compte(sub);
                        if (!u || !orchestrateur) return "L'atelier n'est pas disponible.";
                        // Clé de l'atelier du projet ; un projet sans atelier recevra son identifiant au réveil.
                        const cle = (await atelierDuProjet(db, projet, false, { urlApercu })) ?? projet;
                        return refusOuvertureAtelier(db, { id: sub, orgs: u.orgs }, cle, () =>
                            orchestrateur.vivants(),
                        );
                    },
                }),
            journaliser: (info) =>
                console.info(
                    JSON.stringify({
                        tag: 'mcp',
                        appel: info.appel,
                        sub: info.sub,
                        outil: info.outil,
                        refus: info.refus,
                    }),
                ),
        },
    );
    const entetes = { 'Cache-Control': 'no-store', ...(res.entetes ?? {}) };
    if (res.corps === null) return new NextResponse(null, { status: res.statut, headers: entetes });
    return NextResponse.json(res.corps, { status: res.statut, headers: entetes });
}

export async function GET() {
    return NextResponse.json(
        { error: 'methode_non_supportee' },
        { status: 405, headers: { Allow: 'POST' } },
    );
}
