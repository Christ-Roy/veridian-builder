/**
 * Relais d'entrée des ateliers : HTTP et WebSocket, de Traefik vers le démon ou l'aperçu d'un atelier.
 * Ne lit que l'hôte (cibleDeHote) et le catalogue (resoudre). Ne démarre, n'arrête et n'enregistre rien.
 * Cookie retiré à l'aller, Set-Cookie retiré au retour (défense en profondeur : Traefik le fait aussi).
 * Aucune adresse interne dans une réponse : pages courtes en français.
 */
import http from 'node:http';
import net from 'node:net';
import type { Duplex } from 'node:stream';

import { cibleDeHote, type Cible } from './hote.mts';
import type { Resultat } from './resolution.mts';

export interface OptionsRelais {
    /** domaine public des aperçus (APERCU_DOMAINE) */
    domaine: string;
    /** résout l'atelier d'une cible, par le catalogue de Nomad */
    resoudre: (cible: Cible) => Promise<Resultat>;
    /** délai d'attente de la réponse de l'atelier (HTTP) */
    delaiAmontMs?: number;
    /** délai d'inactivité d'une WebSocket relayée */
    delaiWsMs?: number;
}

/** En-têtes de connexion (RFC 7230 §6.1) : propres à chaque saut, jamais relayés. */
const SAUTS = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

const DELAI_AMONT_MS = 60_000;
const DELAI_WS_MS = 30 * 60_000;
const TAILLE_ENTETES = 16_384;

const PAGE_ABSENT =
    '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Atelier indisponible</title>' +
    '<p>Cet atelier n est pas démarré. Ouvrez le projet depuis Veridian Builder.</p></html>';
const PAGE_AMONT =
    '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Atelier indisponible</title>' +
    '<p>L atelier ne répond pas. Réessayez dans un instant depuis Veridian Builder.</p></html>';

const MOTIFS: Record<number, string> = { 404: 'Not Found', 502: 'Bad Gateway', 503: 'Service Unavailable' };

/** En-têtes de la requête vers l'atelier : sans Cookie, sans en-têtes de saut. */
export function entetesAller(brut: string[]): Record<string, string> {
    const sortie: Record<string, string> = {};
    for (let i = 0; i + 1 < brut.length; i += 2) {
        const cle = brut[i].toLowerCase();
        if (cle === 'cookie' || SAUTS.has(cle)) continue;
        const p = sortie[cle];
        sortie[cle] = p === undefined ? brut[i + 1] : `${p}, ${brut[i + 1]}`;
    }
    return sortie;
}

/** En-têtes de la réponse vers le navigateur : sans Set-Cookie, sans en-têtes de saut. */
export function entetesRetour(h: http.IncomingHttpHeaders): Record<string, string | string[]> {
    const sortie: Record<string, string | string[]> = {};
    for (const [cle, valeur] of Object.entries(h)) {
        const k = cle.toLowerCase();
        if (valeur === undefined || k === 'set-cookie' || SAUTS.has(k)) continue;
        sortie[k] = valeur;
    }
    return sortie;
}

/** Tête d'une réponse 101 (lignes CRLF) sans ses lignes Set-Cookie ; la ligne de statut reste. */
export function filtrerTeteWs(tete: string): string {
    return tete
        .split('\r\n')
        .filter((ligne, i) => i === 0 || !/^set-cookie\s*:/i.test(ligne))
        .join('\r\n');
}

function envoyer(res: http.ServerResponse, statut: number, corps: string, type: string): void {
    res.writeHead(statut, { 'Content-Type': `${type}; charset=utf-8`, 'Content-Length': Buffer.byteLength(corps) });
    res.end(corps);
}

function refuserBrut(socket: Duplex, statut: number, corps: string, type: string): void {
    const octets = Buffer.from(corps, 'utf8');
    const tete = `HTTP/1.1 ${statut} ${MOTIFS[statut] ?? 'Error'}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Length: ${octets.length}\r\nConnection: close\r\n\r\n`;
    socket.end(Buffer.concat([Buffer.from(tete, 'latin1'), octets]));
}

export function creerRelais(o: OptionsRelais): http.Server {
    const delaiAmont = o.delaiAmontMs ?? DELAI_AMONT_MS;
    const delaiWs = o.delaiWsMs ?? DELAI_WS_MS;

    async function surRequete(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        if (req.url === '/__sante') return envoyer(res, 200, 'ok', 'text/plain');
        const cible = cibleDeHote(req.headers.host, o.domaine);
        if (!cible) return envoyer(res, 404, 'Introuvable', 'text/plain');
        const r = await o.resoudre(cible).catch((): Resultat => ({ etat: 'indisponible' }));
        if (r.etat !== 'ok') return envoyer(res, 503, PAGE_ABSENT, 'text/html');

        const amont = http.request({
            host: r.adresse,
            port: r.port,
            method: req.method,
            path: req.url,
            headers: entetesAller(req.rawHeaders),
            timeout: delaiAmont,
        });
        res.on('close', () => amont.destroy());
        amont.on('response', (rep) => {
            res.writeHead(rep.statusCode ?? 502, entetesRetour(rep.headers));
            rep.pipe(res);
        });
        amont.on('timeout', () => amont.destroy(new Error('delai')));
        amont.on('error', () => {
            if (res.headersSent) return res.destroy();
            envoyer(res, 502, PAGE_AMONT, 'text/html');
        });
        req.pipe(amont);
    }

    function surUpgrade(req: http.IncomingMessage, socket: net.Socket, tete: Buffer): void {
        socket.on('error', () => undefined);
        const cible = cibleDeHote(req.headers.host, o.domaine);
        if (!cible) return refuserBrut(socket, 404, 'Introuvable', 'text/plain');
        o.resoudre(cible)
            .then((r) => {
                if (r.etat !== 'ok') return refuserBrut(socket, 503, PAGE_ABSENT, 'text/html');
                const amont = net.connect({ host: r.adresse, port: r.port });
                let entete = Buffer.alloc(0);
                let fini = false;

                const fermer = () => {
                    socket.destroy();
                    amont.destroy();
                };
                socket.on('close', () => amont.destroy());
                amont.on('close', () => socket.destroy());
                socket.setTimeout(delaiWs, fermer);
                amont.setTimeout(delaiWs, fermer);
                amont.on('error', () => {
                    if (!fini) refuserBrut(socket, 502, PAGE_AMONT, 'text/html');
                    else socket.destroy();
                });

                amont.on('connect', () => {
                    const lignes: string[] = [];
                    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
                        const cle = req.rawHeaders[i].toLowerCase();
                        if (cle === 'cookie') continue;
                        if (SAUTS.has(cle) && cle !== 'connection' && cle !== 'upgrade') continue;
                        lignes.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
                    }
                    amont.write(`${req.method} ${req.url} HTTP/1.1\r\n${lignes.join('\r\n')}\r\n\r\n`);
                    if (tete.length > 0) amont.write(tete);
                    socket.pipe(amont);
                });

                amont.on('data', (morceau: Buffer) => {
                    if (fini) return socket.write(morceau);
                    entete = Buffer.concat([entete, morceau]);
                    const i = entete.indexOf('\r\n\r\n');
                    if (i < 0) {
                        if (entete.length > TAILLE_ENTETES) fermer();
                        return;
                    }
                    fini = true;
                    const brut = entete.subarray(0, i).toString('latin1');
                    socket.write(Buffer.from(`${filtrerTeteWs(brut)}\r\n\r\n`, 'latin1'));
                    const reste = entete.subarray(i + 4);
                    if (reste.length > 0) socket.write(reste);
                });
            })
            .catch(() => refuserBrut(socket, 503, PAGE_ABSENT, 'text/html'));
    }

    const serveur = http.createServer({ maxHeaderSize: TAILLE_ENTETES }, (req, res) => {
        surRequete(req, res).catch(() => {
            if (!res.headersSent) envoyer(res, 502, PAGE_AMONT, 'text/html');
        });
    });
    serveur.headersTimeout = 15_000;
    serveur.requestTimeout = 120_000;
    serveur.keepAliveTimeout = 5_000;
    serveur.on('upgrade', surUpgrade);
    return serveur;
}
