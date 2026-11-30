/**
 * Résout l'adresse d'un atelier au catalogue de services de Nomad, par la Task API (socket de la tâche, jeton de
 * l'identité de tâche). Le relais ne fait que LIRE : il n'enregistre, ne lance et n'arrête rien.
 *
 * Noms de services, en accord avec deploy/builder-projet.nomad.hcl :
 *   - démon (a-<projet>)   : `builder-projet-<projet>`          (port `demon`, 8080)
 *   - aperçu (p-<projet>)  : `builder-projet-<projet>-apercu`   (port `apercu`, 3000)
 */
import http from 'node:http';

import type { Cible } from './hote.mts';

export type Resultat = { etat: 'ok'; adresse: string; port: number } | { etat: 'absent' } | { etat: 'indisponible' };

/** Adresse au format du catalogue : chiffres, lettres, point, deux-points, tiret. Rien d'autre (ni espace, ni barre). */
export const ADRESSE_VALIDE = /^[0-9a-zA-Z.:-]+$/;

/** Nom du service Nomad d'un atelier, selon ce qu'il sert. */
export function nomService(cible: Cible): string {
    return cible.kind === 'apercu' ? `builder-projet-${cible.projet}-apercu` : `builder-projet-${cible.projet}`;
}

interface Inscription {
    ServiceName?: unknown;
    Address?: unknown;
    Port?: unknown;
    ModifyIndex?: unknown;
}

/** L'inscription valide la plus récente du service, ou null. Une adresse ou un port mal formés n'est jamais retenu. */
export function choisirInscription(lignes: unknown, nom: string): { adresse: string; port: number } | null {
    if (!Array.isArray(lignes)) return null;
    const bonnes = (lignes as Inscription[])
        .filter(
            (l) =>
                l !== null &&
                typeof l === 'object' &&
                l.ServiceName === nom &&
                typeof l.Address === 'string' &&
                ADRESSE_VALIDE.test(l.Address) &&
                Number.isInteger(l.Port) &&
                (l.Port as number) >= 1 &&
                (l.Port as number) <= 65535,
        )
        .sort((a, b) => (Number(b.ModifyIndex) || 0) - (Number(a.ModifyIndex) || 0));
    const meilleure = bonnes[0];
    if (!meilleure) return null;
    return { adresse: meilleure.Address as string, port: meilleure.Port as number };
}

export interface OptionsResolveur {
    /** socket de la Task API (`${NOMAD_SECRETS_DIR}/api.sock`), ou null si absent */
    socket: string | null;
    /** jeton de l'identité de tâche (NOMAD_TOKEN) */
    jeton: string;
    /** espace de noms des ateliers */
    namespace: string;
    maintenant?: () => number;
}

const DELAI_MS = 5_000;
const CACHE_TROUVE_MS = 30_000;
const CACHE_ABSENT_MS = 5_000;

function lire(o: OptionsResolveur, chemin: string): Promise<{ statut: number; corps: unknown }> {
    return new Promise((resolve, reject) => {
        if (!o.socket || !o.jeton) return reject(new Error('non_configure'));
        const req = http.request(
            {
                socketPath: o.socket,
                path: `${chemin}?namespace=${encodeURIComponent(o.namespace)}`,
                method: 'GET',
                headers: { 'X-Nomad-Token': o.jeton, Host: 'localhost' },
                timeout: DELAI_MS,
            },
            (res) => {
                let texte = '';
                res.setEncoding('utf8');
                res.on('data', (d: string) => (texte += d));
                res.on('end', () => {
                    let corps: unknown = null;
                    try {
                        corps = texte ? (JSON.parse(texte) as unknown) : null;
                    } catch {
                        corps = null;
                    }
                    resolve({ statut: res.statusCode ?? 0, corps });
                });
                res.on('error', reject);
            },
        );
        req.on('timeout', () => req.destroy(new Error('delai')));
        req.on('error', reject);
        req.end();
    });
}

/** Un résolveur mis en cache : 30 s pour un atelier trouvé, 5 s pour une absence, rien pour une panne. */
export function creerResolveur(o: OptionsResolveur): (cible: Cible) => Promise<Resultat> {
    const cache = new Map<string, { res: Resultat; jusqua: number }>();
    const maintenant = o.maintenant ?? Date.now;
    return async (cible) => {
        const nom = nomService(cible);
        const t = maintenant();
        const vu = cache.get(nom);
        if (vu && vu.jusqua > t) return vu.res;
        let res: Resultat;
        try {
            const r = await lire(o, `/v1/service/${encodeURIComponent(nom)}`);
            if (r.statut === 404) {
                res = { etat: 'absent' };
            } else if (r.statut !== 200) {
                console.warn(JSON.stringify({ tag: '[relais] catalogue', statut: r.statut }));
                return { etat: 'indisponible' };
            } else {
                const adr = choisirInscription(r.corps, nom);
                res = adr ? { etat: 'ok', ...adr } : { etat: 'absent' };
            }
        } catch (e) {
            console.warn(JSON.stringify({ tag: '[relais] catalogue', cause: e instanceof Error ? e.message : 'erreur' }));
            return { etat: 'indisponible' };
        }
        cache.set(nom, { res, jusqua: t + (res.etat === 'ok' ? CACHE_TROUVE_MS : CACHE_ABSENT_MS) });
        return res;
    };
}
