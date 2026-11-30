import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { creerRelais } from '../src/relais.mts';
import { creerResolveur } from '../src/resolution.mts';

const D = 'agence-veridian.fr';
const JETON = 'jeton-de-test-nomad';
const PRESENT = '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c';
const ABSENT = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const INVALIDE = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const CACHE = '2c3d4e5f-6071-4b8c-9d0e-1f2a3b4c5d6e';
const nomDemon = (p: string) => `builder-projet-${p}`;
const nomApercu = (p: string) => `builder-projet-${p}-apercu`;

/** Connexions ouvertes par serveur : détruites en fin de suite, pour que le processus de test se termine. */
const suivis = new Map<http.Server, Set<net.Socket>>();
function suivre(serveur: http.Server): http.Server {
    const ens = new Set<net.Socket>();
    suivis.set(serveur, ens);
    serveur.on('connection', (sock: net.Socket) => {
        ens.add(sock);
        sock.on('close', () => ens.delete(sock));
    });
    return serveur;
}

type Atelier = { serveur: http.Server; port: number; recus: http.IncomingHttpHeaders[]; appels: number };

/** Faux atelier : répond en JSON (avec un Set-Cookie), fait écho en WebSocket, et ne répond jamais sur /lent. */
function faux(nom: string): Promise<Atelier> {
    const atelier: Atelier = { serveur: undefined as unknown as http.Server, port: 0, recus: [], appels: 0 };
    atelier.serveur = suivre(http.createServer((req, res) => {
        atelier.recus.push(req.headers);
        if (req.url === '/lent') return;
        let corps = '';
        req.setEncoding('utf8');
        req.on('data', (d: string) => (corps += d));
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'session=secrete; Path=/' });
            res.end(JSON.stringify({ nom, methode: req.method, url: req.url, cookie: req.headers.cookie ?? null, corps }));
        });
    }));
    atelier.serveur.on('upgrade', (req, sock) => {
        atelier.recus.push(req.headers);
        sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSet-Cookie: session=secrete\r\n\r\n');
        sock.on('data', (d) => sock.write(d));
        sock.on('error', () => undefined);
    });
    return new Promise((resolve) =>
        atelier.serveur.listen(0, '127.0.0.1', () => {
            atelier.port = (atelier.serveur.address() as net.AddressInfo).port;
            resolve(atelier);
        }),
    );
}

/** Fausse Task API sur un socket Unix, avec le même chemin et le même jeton que la vraie. */
function fauxNomad(dossier: string, registre: Map<string, unknown>, appels: string[]): Promise<http.Server> {
    const serveur = suivre(http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://local');
        appels.push(`${url.pathname}|${url.searchParams.get('namespace')}`);
        if (req.headers['x-nomad-token'] !== JETON) {
            res.writeHead(403, { 'Content-Type': 'text/plain' });
            res.end('Permission denied');
            return;
        }
        const nom = decodeURIComponent(url.pathname.replace('/v1/service/', ''));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(registre.get(nom) ?? []));
    }));
    return new Promise((resolve) => serveur.listen(path.join(dossier, 'api.sock'), () => resolve(serveur)));
}

function requete(port: number, hote: string, chemin: string, o: { methode?: string; corps?: string; entetes?: Record<string, string> } = {}) {
    return new Promise<{ statut: number; entetes: http.IncomingHttpHeaders; corps: string }>((resolve, reject) => {
        const req = http.request(
            { host: '127.0.0.1', port, path: chemin, method: o.methode ?? 'GET', headers: { host: hote, ...(o.entetes ?? {}) } },
            (res) => {
                let corps = '';
                res.setEncoding('utf8');
                res.on('data', (d: string) => (corps += d));
                res.on('end', () => resolve({ statut: res.statusCode ?? 0, entetes: res.headers, corps }));
            },
        );
        req.setTimeout(5000, () => req.destroy(new Error('delai')));
        req.on('error', reject);
        req.end(o.corps);
    });
}

/** Ouvre une WebSocket brute vers le relais ; rend la tête de la réponse et la socket. */
function ouvrirWs(port: number, hote: string, entetes: Record<string, string> = {}) {
    return new Promise<{ tete: string; sock: net.Socket }>((resolve, reject) => {
        const sock = net.connect(port, '127.0.0.1');
        let tete = '';
        sock.setEncoding('utf8');
        sock.on('error', reject);
        sock.on('connect', () => {
            const lignes = Object.entries({ Host: hote, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'dGVzdA==', 'Sec-WebSocket-Version': '13', ...entetes });
            sock.write(`GET /ws HTTP/1.1\r\n${lignes.map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
        });
        const surDonnees = (d: string) => {
            tete += d;
            if (tete.includes('\r\n\r\n')) {
                sock.off('data', surDonnees);
                resolve({ tete: tete.slice(0, tete.indexOf('\r\n\r\n') + 4), sock });
            }
        };
        sock.on('data', surDonnees);
    });
}

let dossier = '';
let ateliers: { demon: Atelier; apercu: Atelier };
let serveurNomad: http.Server;
let relais: http.Server;
let port = 0;
let relaisSansNomad: http.Server;
let portSansNomad = 0;
const appelsNomad: string[] = [];
const registre = new Map<string, unknown>();

before(async () => {
    dossier = await mkdtemp(path.join(tmpdir(), 'relais-test-'));
    ateliers = { demon: await faux('demon'), apercu: await faux('apercu') };
    registre.set(nomDemon(PRESENT), [{ ServiceName: nomDemon(PRESENT), Address: '127.0.0.1', Port: ateliers.demon.port, ModifyIndex: 7 }]);
    registre.set(nomApercu(PRESENT), [{ ServiceName: nomApercu(PRESENT), Address: '127.0.0.1', Port: ateliers.apercu.port, ModifyIndex: 8 }]);
    registre.set(nomApercu(INVALIDE), [{ ServiceName: nomApercu(INVALIDE), Address: 'evil host;', Port: 0, ModifyIndex: 1 }]);
    registre.set(nomApercu(CACHE), [{ ServiceName: nomApercu(CACHE), Address: '127.0.0.1', Port: ateliers.apercu.port, ModifyIndex: 9 }]);
    serveurNomad = await fauxNomad(dossier, registre, appelsNomad);
    const resoudre = creerResolveur({ socket: path.join(dossier, 'api.sock'), jeton: JETON, namespace: 'builder' });
    relais = suivre(creerRelais({ domaine: D, resoudre, delaiAmontMs: 300, delaiWsMs: 500 }));
    await new Promise<void>((r) => relais.listen(0, '127.0.0.1', () => r()));
    port = (relais.address() as net.AddressInfo).port;
    relaisSansNomad = suivre(creerRelais({ domaine: D, resoudre: creerResolveur({ socket: path.join(dossier, "absent.sock"), jeton: JETON, namespace: "builder" }) }));
    await new Promise<void>((r) => relaisSansNomad.listen(0, '127.0.0.1', () => r()));
    portSansNomad = (relaisSansNomad.address() as net.AddressInfo).port;
});

after(async () => {
    for (const s of [relais, relaisSansNomad, serveurNomad, ateliers?.demon.serveur, ateliers?.apercu.serveur]) {
        if (!s) continue;
        for (const sock of suivis.get(s) ?? []) sock.destroy();
        s.closeAllConnections?.();
        await new Promise<void>((r) => s.close(() => r()));
    }
    await rm(dossier, { recursive: true, force: true });
});

test('hôte refusé : 404 sans rien révéler, et aucune lecture à la Task API', async () => {
    const avant = appelsNomad.length;
    for (const hote of ['evil.com', `p-${PRESENT}.veridian.site`, `a-${PRESENT}.${D}.evil.com`]) {
        const r = await requete(port, hote, '/');
        assert.equal(r.statut, 404, hote);
        assert.equal(r.corps.includes(PRESENT), false);
    }
    assert.equal(appelsNomad.length, avant);
});

test('projet mal formé : 404, sans lecture à la Task API', async () => {
    const avant = appelsNomad.length;
    const r = await requete(port, `p-abc.${D}`, '/');
    assert.equal(r.statut, 404);
    assert.equal(appelsNomad.length, avant);
});

test('atelier absent : 503 en français, sans adresse ni port interne', async () => {
    const r = await requete(port, `p-${ABSENT}.${D}`, '/');
    assert.equal(r.statut, 503);
    assert.match(r.corps, /Veridian Builder/);
    assert.equal(/127\.0\.0\.1|\d{4,5}/.test(r.corps), false, r.corps);
});

test('inscription au catalogue invalide (adresse malformée) : traitée comme absente', async () => {
    const r = await requete(port, `p-${INVALIDE}.${D}`, '/');
    assert.equal(r.statut, 503);
});

test('HTTP relayé : p- vers l aperçu, a- vers le démon, Cookie retiré à l aller, Set-Cookie retiré au retour', async () => {
    const apercu = await requete(port, `p-${PRESENT}.${D}`, '/api/x?y=1', { entetes: { Cookie: 'auth=1' } });
    assert.equal(apercu.statut, 200);
    const corpsApercu = JSON.parse(apercu.corps);
    assert.equal(corpsApercu.nom, 'apercu');
    assert.equal(corpsApercu.url, '/api/x?y=1');
    assert.equal(corpsApercu.cookie, null);
    assert.equal(apercu.entetes['set-cookie'], undefined);

    const demon = await requete(port, `a-${PRESENT}.${D}`, '/health');
    assert.equal(JSON.parse(demon.corps).nom, 'demon');
});

test('corps de requête relayé tel quel', async () => {
    const r = await requete(port, `a-${PRESENT}.${D}`, '/fs/write', { methode: 'POST', corps: 'bonjour' });
    assert.equal(JSON.parse(r.corps).corps, 'bonjour');
});

test('atelier qui ne répond pas : 502 au bout du délai, sans adresse interne', async () => {
    const r = await requete(port, `a-${PRESENT}.${D}`, '/lent');
    assert.equal(r.statut, 502);
    assert.equal(/127\.0\.0\.1/.test(r.corps), false);
});

test('WebSocket relayée : écho, Cookie absent côté atelier, Set-Cookie retiré', async () => {
    const avant = ateliers.demon.recus.length;
    const { tete, sock } = await ouvrirWs(port, `a-${PRESENT}.${D}`, { Cookie: 'auth=1' });
    try {
        assert.match(tete, /^HTTP\/1\.1 101 /);
        assert.equal(/set-cookie/i.test(tete), false, tete);
        const recu = new Promise<string>((resolve) => sock.once('data', (d: string | Buffer) => resolve(String(d))));
        sock.write('ping');
        assert.equal(await recu, 'ping');
    } finally {
        sock.destroy();
    }
    const vu = ateliers.demon.recus.slice(avant).at(-1);
    assert.ok(vu);
    assert.equal(vu.cookie, undefined);
});

test('WebSocket inactive coupée au bout du délai', async () => {
    const { sock } = await ouvrirWs(port, `a-${PRESENT}.${D}`);
    const ferme = new Promise<void>((resolve) => sock.once('close', () => resolve()));
    const delai = new Promise<'delai'>((resolve) => setTimeout(() => resolve('delai'), 2000));
    assert.equal(await Promise.race([ferme.then(() => 'ferme' as const), delai]), 'ferme');
});

test('santé : /__sante répond 200 pour le check Nomad', async () => {
    const r = await requete(port, '127.0.0.1', '/__sante');
    assert.equal(r.statut, 200);
    assert.equal(r.corps, 'ok');
});

test('Task API injoignable : 503, sans détail interne', async () => {
    const r = await requete(portSansNomad, `p-${PRESENT}.${D}`, '/');
    assert.equal(r.statut, 503);
    assert.equal(/absent\.sock|api\.sock/.test(r.corps), false);
});

test('résolution mise en cache : une seule lecture à la Task API sur deux requêtes', async () => {
    const avant = appelsNomad.filter((a) => a.includes(nomApercu(CACHE))).length;
    await requete(port, `p-${CACHE}.${D}`, '/');
    await requete(port, `p-${CACHE}.${D}`, '/');
    const apres = appelsNomad.filter((a) => a.includes(nomApercu(CACHE))).length;
    assert.equal(apres - avant, 1);
});

test('en-têtes trop grands refusés (431)', async () => {
    const statut = await new Promise<string>((resolve) => {
        const sock = net.connect(port, '127.0.0.1');
        let tete = '';
        sock.on('data', (d) => {
            tete += d.toString();
            if (tete.length > 12) {
                resolve(tete.slice(0, 12));
                sock.destroy();
            }
        });
        sock.on('error', () => resolve('erreur'));
        sock.on('connect', () => sock.write(`GET / HTTP/1.1\r\nHost: p-${PRESENT}.${D}\r\nX-Gros: ${'a'.repeat(20000)}\r\n\r\n`));
    });
    assert.equal(statut, 'HTTP/1.1 431');
});
