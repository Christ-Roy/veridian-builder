import { db } from '@onlook/db/src/client';
import { DepotDrizzle } from '@/server/publication/depot';
import { servirSite } from '@/server/publication/servir';

/**
 * Service des sites publiés. Le proxy réécrit ici toute requête dont l'hôte est sous SITES_DOMAINE ;
 * l'hôte (slug) est relu depuis l'en-tête Host. Lecture seule : aucun code du site n'est exécuté.
 */
export const dynamic = 'force-dynamic';

async function traiter(requete: Request): Promise<Response> {
    return servirSite(requete, {
        depot: new DepotDrizzle(db),
        domaine: process.env.SITES_DOMAINE,
    });
}

export const GET = traiter;
export const HEAD = traiter;
