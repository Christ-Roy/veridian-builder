import { parametresLogout } from '@/lib/auth/oidc';
import { verifierLogoutToken } from '@/lib/auth/backchannel';
import { revoquerPourLogout } from '@/lib/auth/session';
import { db } from '@onlook/db/src/client';
import { createRemoteJWKSet } from 'jose';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

let jwks: { uri: string; cle: ReturnType<typeof createRemoteJWKSet> } | undefined;

/**
 * Déconnexion back-channel : le Hub envoie un logout_token signé (POST, form). On le vérifie (émetteur, audience, ES256,
 * événement, pas de nonce), puis on révoque les sessions visées. Un jeton faux reçoit 400 et ne révoque rien.
 */
export async function POST(request: Request) {
    const corps = new URLSearchParams(await request.text());
    const jeton = corps.get('logout_token');
    const refus = (raison: string) =>
        NextResponse.json({ error: raison }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    if (!jeton) return refus('logout_token_absent');

    try {
        const p = await parametresLogout();
        if (!jwks || jwks.uri !== p.jwksUri) jwks = { uri: p.jwksUri, cle: createRemoteJWKSet(new URL(p.jwksUri)) };
        const cible = await verifierLogoutToken(jeton, { issuer: p.issuer, audience: p.clientId, cle: jwks.cle });
        await revoquerPourLogout(db, cible);
        return new NextResponse(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
        console.warn('[auth] logout_token refusé', err instanceof Error ? err.message : err);
        return refus('logout_token_invalide');
    }
}
