import { normaliserChemin } from './chemins';
import type { DepotPublication, FichierPublie } from './depot';
import { resoudreHote } from './hote';

/** Préfixe interne de la route de service. Le proxy y réécrit toute requête d'un hôte de site. */
export const PREFIXE_SITE = '/site-publie';

export interface OptionsServir {
    depot: DepotPublication;
    /** SITES_DOMAINE */
    domaine: string | null | undefined;
}

const EN_TETES_SECURITE: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/** Réponse sans corps. Jamais de Set-Cookie : un site publié ne pose aucun cookie. */
function reponseSimple(statut: number, extra: Record<string, string> = {}): Response {
    return new Response(null, {
        status: statut,
        headers: { ...EN_TETES_SECURITE, 'Cache-Control': 'no-cache', ...extra },
    });
}

function cacheDe(chemin: string, typeMime: string): string {
    if (chemin.startsWith('_next/static/')) return 'public, max-age=31536000, immutable';
    if (typeMime.startsWith('text/html')) return 'public, max-age=0, must-revalidate';
    return 'public, max-age=3600';
}

function reponseFichier(requete: Request, f: FichierPublie, chemin: string, statut: number): Response {
    const etag = `"${f.empreinte}"`;
    const entetes: Record<string, string> = {
        ...EN_TETES_SECURITE,
        'Content-Type': f.typeMime,
        'Content-Length': String(f.taille),
        ETag: etag,
        'Cache-Control': statut === 200 ? cacheDe(chemin, f.typeMime) : 'no-cache',
    };
    if (f.typeMime === 'image/svg+xml') {
        // un SVG ouvert directement ne doit ni exécuter de script ni charger de ressource
        entetes['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }
    if (statut === 200 && (requete.headers.get('if-none-match') ?? '').split(',').map((s) => s.trim()).includes(etag)) {
        const { 'Content-Length': _ignore, 'Content-Type': _type, ...sansCorps } = entetes;
        return new Response(null, { status: 304, headers: sansCorps });
    }
    const corps = requete.method === 'HEAD'
        ? null
        : new Uint8Array(f.contenu);
    return new Response(corps, { status: statut, headers: entetes });
}

/**
 * Sert un fichier d'un site publié, selon l'en-tête Host. Un hôte qui n'est pas `<slug>.<SITES_DOMAINE>` valide reçoit 404
 * sans accès à la base. Chemins : exact, puis `.html`, puis `/index.html`, puis `404.html` du site, sinon 404. Un chemin
 * terminé par `/` sert `<dossier>/index.html` ou, à défaut, `<dossier>.html` : l'export de Next (sans `trailingSlash`)
 * écrit `produit/x.html`, et la fiche doit répondre à `/produit/x/` comme à `/produit/x`.
 * Aucune exécution de code : on lit des octets stockés.
 */
export async function servirSite(requete: Request, options: OptionsServir): Promise<Response> {
    const hote = resoudreHote(requete.headers.get('host'), options.domaine);
    if (hote.type !== 'site') return reponseSimple(404);
    if (requete.method !== 'GET' && requete.method !== 'HEAD') {
        return reponseSimple(405, { Allow: 'GET, HEAD' });
    }

    const url = new URL(requete.url);
    let brut = url.pathname.startsWith(PREFIXE_SITE) ? url.pathname.slice(PREFIXE_SITE.length) : url.pathname;
    try {
        brut = decodeURIComponent(brut);
    } catch {
        return reponseSimple(400);
    }
    let relatif = brut.replace(/^\/+/, '');
    const dossier = relatif.endsWith('/') ? relatif.replace(/\/+$/, '') : '';
    if (relatif === '' || relatif.endsWith('/')) relatif += 'index.html';
    if (normaliserChemin(relatif) === null) return reponseSimple(400);

    const publication = await options.depot.trouverParSlug(hote.slug);
    if (!publication || publication.etat !== 'en_ligne') return reponseSimple(404);

    const candidats = [
        ...new Set([relatif, `${relatif}.html`, `${relatif}/index.html`, ...(dossier ? [`${dossier}.html`] : [])]),
    ];
    for (const c of candidats) {
        const chemin = normaliserChemin(c);
        if (chemin === null) continue;
        const f = await options.depot.lireFichier(publication.id, publication.version, chemin);
        if (f) return reponseFichier(requete, f, chemin, 200);
    }

    const page404 = await options.depot.lireFichier(publication.id, publication.version, '404.html');
    if (page404) return reponseFichier(requete, page404, '404.html', 404);
    return reponseSimple(404, { 'Content-Type': 'text/plain; charset=utf-8' });
}
