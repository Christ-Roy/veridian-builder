import { cleSession, COOKIE_SESSION } from '@/lib/auth/cookies';
import { lireJetonSession } from '@/lib/auth/jetons';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Valide la signature du cookie de session (sans base) et retire un cookie falsifié ou expiré. La
 * présence réelle de la session (révocation comprise) est vérifiée par les layouts et tRPC. Expose aussi le chemin
 * courant aux layouts (en-tête x-pathname) pour le retour après connexion.
 */
export async function proxy(request: NextRequest) {
    const entetes = new Headers(request.headers);
    entetes.set('x-pathname', request.nextUrl.pathname);
    const reponse = NextResponse.next({ request: { headers: entetes } });

    const jeton = request.cookies.get(COOKIE_SESSION)?.value;
    if (jeton && !(await lireJetonSession(cleSession(), jeton))) {
        reponse.cookies.delete(COOKIE_SESSION);
    }
    return reponse;
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         */
        '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
};
