import { cleSession, COOKIE_SESSION } from '@/lib/auth/cookies';
import { lireJetonSession } from '@/lib/auth/jetons';
import { resoudreHote } from '@/server/publication/hote';
import { PREFIXE_SITE } from '@/server/publication/servir';
import { NextResponse, type NextRequest } from 'next/server';

/** Fichiers statiques de Builder lui-même : pas de session à relire pour eux. */
const STATIQUE_BUILDER = /^\/(_next\/static|_next\/image|favicon\.ico)|\.(svg|png|jpg|jpeg|gif|webp)$/;

/**
 * Sous le domaine des sites publiés : réécriture vers la route de service, sans lecture ni pose de session Builder.
 * Sinon, valide la signature du cookie de session (sans base) et retire un cookie falsifié ou expiré. La présence
 * réelle de la session (révocation comprise) est vérifiée par les layouts et tRPC. Expose aussi le chemin courant
 * aux layouts (en-tête x-pathname) pour le retour après connexion.
 */
export async function proxy(request: NextRequest) {
    const hote = resoudreHote(request.headers.get('host'), process.env.SITES_DOMAINE);
    if (hote.type !== 'hors') {
        const cible = request.nextUrl.clone();
        cible.pathname = `${PREFIXE_SITE}${request.nextUrl.pathname}`;
        return NextResponse.rewrite(cible);
    }

    const entetes = new Headers(request.headers);
    entetes.set('x-pathname', request.nextUrl.pathname);
    const reponse = NextResponse.next({ request: { headers: entetes } });

    if (STATIQUE_BUILDER.test(request.nextUrl.pathname)) {
        return reponse;
    }

    const jeton = request.cookies.get(COOKIE_SESSION)?.value;
    if (jeton && !(await lireJetonSession(cleSession(), jeton))) {
        reponse.cookies.delete(COOKIE_SESSION);
    }
    return reponse;
}

export const config = {
    matcher: [
        /*
         * Toutes les requêtes passent ici, y compris les fichiers statiques : les sites publiés en ont besoin (leur
         * export a ses propres /_next/static). Ceux de Builder sont laissés passer tout de suite (STATIQUE_BUILDER).
         * 11/12 : ce matcher excluait _next/static ; sur l'hôte d'un site, CSS et JS de l'export tombaient sur les
         * fichiers de Builder (404) et la vitrine publiée s'affichait sans aucun style.
         */
        '/:chemin*',
    ],
};
