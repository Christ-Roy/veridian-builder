/**
 * Connecteur de Builder vers l'API d'une boutique (docs/CONTRAT-BOUTIQUE.md). Serveur seulement : il porte la clé
 * privée du site, qui ne passe jamais dans le navigateur.
 *
 * - L'origine de l'API est bornée à BOUTIQUES_API_AUTORISEES : sans cette borne, le serveur de Builder appellerait
 *   n'importe quelle adresse donnée par un utilisateur (SSRF vers le réseau interne).
 * - Aucune redirection suivie (une 30x vers une autre origine contournerait la borne).
 * - Chaque réponse est validée par le contrat ; hors contrat = panne de la boutique, rendue en clair.
 */
import type { z } from 'zod';

import type { Produit, ProduitCreation, ProduitModification } from './contrat';
import { listeClients, listeCommandes, listeProduits, listeUtilisateurs, produit } from './contrat';

export const DELAI_MS = 10_000;
const API_PAR_DEFAUT = 'https://passerelle.veridian.site';

export type CodeErreurBoutique =
    | 'origine_refusee'
    | 'cle_refusee'
    | 'introuvable'
    | 'slug_pris'
    | 'modifie_ailleurs'
    | 'validation'
    | 'debit'
    | 'indisponible'
    | 'hors_contrat';

export class ErreurBoutique extends Error {
    readonly nom = 'ErreurBoutique';
    constructor(
        readonly code: CodeErreurBoutique,
        message: string,
        readonly champs: string[] = [],
    ) {
        super(message);
    }
}

/** Origines autorisées : liste séparée par des virgules, https seulement, sans chemin. */
export function originesAutorisees(brut: string | undefined): string[] {
    const liste = (brut ?? API_PAR_DEFAUT)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    return liste.filter((o) => {
        try {
            const u = new URL(o);
            return u.protocol === 'https:' && u.origin === o;
        } catch {
            return false;
        }
    });
}

/** Rend l'origine normalisée si elle est autorisée, sinon lève `origine_refusee`. */
export function verifierOrigine(apiUrl: string, autorisees: string[]): string {
    let origine: string;
    try {
        const u = new URL(apiUrl);
        if (u.protocol !== 'https:' || u.username || u.password) throw new Error();
        origine = u.origin;
    } catch {
        throw new ErreurBoutique('origine_refusee', 'adresse d API invalide (https://… attendu)');
    }
    if (!autorisees.includes(origine)) {
        throw new ErreurBoutique('origine_refusee', `API de boutique non autorisée : ${origine}`);
    }
    return origine;
}

export interface OptionsConnecteur {
    origine: string;
    clePrivee: string;
    clePublique: string;
    /** `<hub_user_id> <email>` : gravé dans le journal de la boutique à chaque écriture */
    acteur: string;
    f?: typeof fetch;
}

export class ConnecteurBoutique {
    private readonly f: typeof fetch;
    constructor(private readonly o: OptionsConnecteur) {
        this.f = o.f ?? fetch;
    }

    listerProduits(apres?: string): Promise<z.infer<typeof listeProduits>> {
        const q = new URLSearchParams({
            limite: '100',
            ...(apres ? { apres } : {}),
        });
        return this.appel('GET', `/v1/gestion/produits?${q}`, listeProduits);
    }

    /** Toutes les pages : sert l'instantané d'affichage écrit dans le projet. */
    async tousLesProduits(): Promise<Produit[]> {
        const tous: Produit[] = [];
        let apres: string | undefined;
        for (let page = 0; page < 50; page++) {
            const r = await this.listerProduits(apres);
            tous.push(...r.produits);
            if (!r.suivant) return tous;
            apres = r.suivant;
        }
        throw new ErreurBoutique('hors_contrat', 'pagination sans fin');
    }

    lireProduit(id: string): Promise<Produit> {
        return this.appel('GET', `/v1/gestion/produits/${encodeURIComponent(id)}`, produit);
    }

    creerProduit(p: ProduitCreation): Promise<Produit> {
        return this.appel('POST', '/v1/gestion/produits', produit, p);
    }

    modifierProduit(id: string, m: ProduitModification): Promise<Produit> {
        return this.appel('PATCH', `/v1/gestion/produits/${encodeURIComponent(id)}`, produit, m);
    }

    listerCommandes(apres?: string) {
        const q = new URLSearchParams({
            limite: '50',
            ...(apres ? { apres } : {}),
        });
        return this.appel('GET', `/v1/gestion/commandes?${q}`, listeCommandes);
    }

    listerClients(apres?: string) {
        const q = new URLSearchParams({
            limite: '50',
            ...(apres ? { apres } : {}),
        });
        return this.appel('GET', `/v1/gestion/clients?${q}`, listeClients);
    }

    listerUtilisateurs() {
        return this.appel('GET', '/v1/gestion/utilisateurs', listeUtilisateurs);
    }

    private async appel<S extends z.ZodTypeAny>(
        methode: 'GET' | 'POST' | 'PATCH',
        chemin: string,
        schema: S,
        corps?: unknown,
    ): Promise<z.infer<S>> {
        let r: Response;
        try {
            r = await this.f(this.o.origine + chemin, {
                method: methode,
                redirect: 'manual',
                headers: {
                    'x-site-cle': this.o.clePrivee,
                    ...(methode === 'GET'
                        ? {}
                        : {
                              'x-acteur': this.o.acteur,
                              'content-type': 'application/json',
                          }),
                },
                body: corps === undefined ? undefined : JSON.stringify(corps),
                signal: AbortSignal.timeout(DELAI_MS),
            });
        } catch (e) {
            throw new ErreurBoutique(
                'indisponible',
                `boutique injoignable : ${(e as Error).message}`,
            );
        }
        const json: unknown = await r.json().catch(() => null);
        if (r.ok) {
            const v = schema.safeParse(json);
            if (!v.success)
                throw new ErreurBoutique('hors_contrat', 'réponse de la boutique hors contrat');
            return v.data;
        }
        const code = (json as { erreur?: unknown } | null)?.erreur;
        const champs = (json as { champs?: unknown } | null)?.champs;
        const liste = Array.isArray(champs)
            ? champs.filter((c): c is string => typeof c === 'string')
            : [];
        if (r.status === 401 || r.status === 403)
            throw new ErreurBoutique('cle_refusee', 'la boutique refuse la clé de ce projet');
        if (r.status === 404)
            throw new ErreurBoutique('introuvable', 'introuvable dans la boutique');
        if (r.status === 409 && code === 'slug_pris')
            throw new ErreurBoutique('slug_pris', 'cette adresse de produit est déjà prise');
        if (r.status === 409)
            throw new ErreurBoutique(
                'modifie_ailleurs',
                'le produit a été modifié entre-temps : rechargez-le',
            );
        if (r.status === 400)
            throw new ErreurBoutique('validation', 'la boutique refuse ces valeurs', liste);
        if (r.status === 429)
            throw new ErreurBoutique(
                'debit',
                'trop de requêtes vers la boutique, réessayez dans un instant',
            );
        if (r.status >= 300 && r.status < 400)
            throw new ErreurBoutique('hors_contrat', 'redirection refusée');
        throw new ErreurBoutique('indisponible', `la boutique a répondu ${r.status}`);
    }
}
