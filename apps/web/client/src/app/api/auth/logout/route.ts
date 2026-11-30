import { env } from '@/env';
import { urlDeconnexionHub } from '@/lib/auth/oidc';
import { fermerSessionCourante } from '@/lib/auth/session';
import { db } from '@onlook/db/src/client';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Déconnexion : révoque la session de l'app, puis envoie vers la fin de session du Hub (qui prévient les autres apps par
 * back-channel). Si le Hub ne répond pas, on reste sur l'accueil de l'app, déjà déconnectée localement.
 */
export async function POST() {
    await fermerSessionCourante(db);
    let destination = `${env.APP_URL}/`;
    try {
        destination = await urlDeconnexionHub();
    } catch (err) {
        console.error('[auth] fin de session du Hub indisponible', err);
    }
    return NextResponse.redirect(destination, 303);
}
