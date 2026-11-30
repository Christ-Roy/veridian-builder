import { env } from '@/env';
import { cleTransaction, COOKIE_TRANSACTION, optionsCookieTransaction } from '@/lib/auth/cookies';
import { chiffrerTransaction, retourSur } from '@/lib/auth/jetons';
import { nouvelleTransaction, urlAutorisation } from '@/lib/auth/oidc';
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';

export const dynamic = 'force-dynamic';

/**
 * Lance la connexion au Hub. `?silencieux=1` demande `prompt=none` (aucun écran) ; l'appelant gère le `login_required`
 * au retour. La transaction (state, nonce, PKCE) part dans un cookie chiffré de 10 minutes.
 */
export async function GET(request: NextRequest) {
    const silencieux = request.nextUrl.searchParams.get('silencieux') === '1';
    const retour = retourSur(request.nextUrl.searchParams.get('retour'));
    try {
        const tx = await nouvelleTransaction();
        const jeton = await chiffrerTransaction(cleTransaction(), {
            state: tx.state,
            nonce: tx.nonce,
            verifier: tx.verifier,
            retour,
            silencieux,
        });
        const magasin = await cookies();
        magasin.set(COOKIE_TRANSACTION, jeton, optionsCookieTransaction);
        const destination = await urlAutorisation({ state: tx.state, nonce: tx.nonce, challenge: tx.challenge, silencieux });
        return NextResponse.redirect(destination);
    } catch (err) {
        console.error('[auth] démarrage de connexion impossible', err);
        return NextResponse.redirect(new URL('/login?erreur=hub_indisponible', env.APP_URL));
    }
}
