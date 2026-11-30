import { env } from '@/env';
import { cleTransaction, COOKIE_TRANSACTION } from '@/lib/auth/cookies';
import { dechiffrerTransaction } from '@/lib/auth/jetons';
import { echangerCode, erreurRetour } from '@/lib/auth/oidc';
import { synchroniserUtilisateur } from '@/lib/auth/utilisateur';
import { ouvrirSession } from '@/lib/auth/session';
import { db } from '@onlook/db/src/client';
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';

export const dynamic = 'force-dynamic';

const ERREURS_SILENCIEUSES = new Set(['login_required', 'interaction_required', 'consent_required']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Retour du Hub. Erreur silencieuse (`login_required`) : renvoi vers /login, sans boucle (une seule tentative
 * `prompt=none` par visite). Succès : échange du code (PKCE, nonce, state, signature vérifiés), copie de l'utilisateur,
 * session de l'app, retour à la page demandée. L'origine vient de APP_URL, jamais de l'en-tête Host.
 */
export async function GET(request: NextRequest) {
    const magasin = await cookies();
    const tx = await dechiffrerTransaction(cleTransaction(), magasin.get(COOKIE_TRANSACTION)?.value);
    magasin.delete(COOKIE_TRANSACTION);
    const versLogin = (erreur: string, retour?: string) => {
        const q = new URLSearchParams({ erreur });
        if (retour) q.set('retour', retour);
        return NextResponse.redirect(new URL(`/login?${q.toString()}`, env.APP_URL));
    };

    if (!tx) return versLogin('transaction');

    const erreur = erreurRetour(request.nextUrl);
    if (erreur) {
        if (tx.silencieux && ERREURS_SILENCIEUSES.has(erreur)) {
            return NextResponse.redirect(new URL(`/login?retour=${encodeURIComponent(tx.retour)}`, env.APP_URL));
        }
        return versLogin(erreur, tx.retour);
    }

    try {
        // URL publique du retour (celle inscrite au Hub), jamais l'adresse interne du conteneur derrière Traefik ;
        // openid-client exige un vrai objet URL (NextURL n'en est pas un).
        const retourPublic = new URL(`/auth/callback${request.nextUrl.search}`, env.APP_URL);
        const claims = await echangerCode(retourPublic, tx);
        if (!UUID.test(claims.sub)) return versLogin('sub_invalide');
        await synchroniserUtilisateur(db, claims);
        await ouvrirSession(db, claims);
        return NextResponse.redirect(new URL(tx.retour, env.APP_URL));
    } catch (err) {
        console.error('[auth] échec du retour de connexion', err);
        return versLogin('connexion', tx.retour);
    }
}
