import { resoudreHote } from '@/server/publication/hote';
import { PREFIXE_SITE } from '@/server/publication/servir';
import { updateSession } from '@/utils/supabase/middleware';
import { NextResponse, type NextRequest } from 'next/server';

/** Fichiers statiques de Builder lui-même : pas de session à relire pour eux. */
const STATIQUE_BUILDER = /^\/(_next\/static|_next\/image|favicon\.ico)|\.(svg|png|jpg|jpeg|gif|webp)$/;

export async function proxy(request: NextRequest) {
    const hote = resoudreHote(request.headers.get('host'), process.env.SITES_DOMAINE);

    if (hote.type !== 'hors') {
        // Site publié : réécriture vers la route de service. Aucune lecture ni pose de session Builder ici.
        const cible = request.nextUrl.clone();
        cible.pathname = `${PREFIXE_SITE}${request.nextUrl.pathname}`;
        return NextResponse.rewrite(cible);
    }

    if (STATIQUE_BUILDER.test(request.nextUrl.pathname)) {
        return NextResponse.next();
    }

    // update user's auth session
    return await updateSession(request);
}

export const config = {
    matcher: [
        /*
         * Toutes les requêtes passent ici, y compris les fichiers statiques : les sites publiés en ont besoin.
         * Les fichiers statiques de Builder sont laissés passer tout de suite (voir STATIQUE_BUILDER).
         */
        '/:path*',
    ],
};
