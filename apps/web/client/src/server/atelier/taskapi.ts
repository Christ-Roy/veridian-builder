/**
 * Client de la Task API de Nomad, joignable par le socket de secrets de la tâche Builder.
 * Le jeton de tâche (identité de tâche) vient de NOMAD_TOKEN, jamais d'un fichier ni d'un secret rangé.
 * Aucune adresse interne ici : le socket est dérivé de NOMAD_SECRETS_DIR, posé par Nomad.
 */
import { request } from 'node:http';

import { AtelierIndisponible, type ClientNomad, type ReponseNomad } from './orchestrateur';

export function clientTaskApi(options: { socket: string; jeton: string; delaiMs?: number }): ClientNomad {
    return {
        requete(methode, chemin, corps) {
            return new Promise<ReponseNomad>((resolve, reject) => {
                const donnees = corps === undefined ? undefined : JSON.stringify(corps);
                const entetes: Record<string, string | number> = { 'X-Nomad-Token': options.jeton };
                if (donnees !== undefined) {
                    entetes['Content-Type'] = 'application/json';
                    entetes['Content-Length'] = Buffer.byteLength(donnees);
                }
                const req = request(
                    {
                        socketPath: options.socket,
                        path: chemin,
                        method: methode,
                        headers: entetes,
                        timeout: options.delaiMs ?? 10_000,
                    },
                    (res) => {
                        let brut = '';
                        res.setEncoding('utf8');
                        res.on('data', (morceau: string) => {
                            brut += morceau;
                        });
                        res.on('end', () => {
                            let lu: unknown = brut;
                            try {
                                lu = brut ? (JSON.parse(brut) as unknown) : null;
                            } catch {
                                // réponse texte (erreurs Nomad) : gardée telle quelle
                            }
                            resolve({ statut: res.statusCode ?? 0, corps: lu });
                        });
                    },
                );
                req.on('timeout', () => req.destroy(new AtelierIndisponible('Task API : délai dépassé')));
                req.on('error', (e) => reject(new AtelierIndisponible(`Task API injoignable : ${e.message}`)));
                if (donnees !== undefined) req.write(donnees);
                req.end();
            });
        },
    };
}
