/**
 * Suite de sécurité du démon. Lancée contre un démon réel (HTTP + WebSocket) sur un port libre.
 * Chaque test a été vu échouer une fois avant d'être gardé (voir le rapport de l'agent).
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';

import { creerDemon, WS_CONNEXIONS_MAX, WS_MESSAGES_PAR_SECONDE, WS_MESSAGE_MAX } from '../src/app.ts';
import { Fichiers, MAX_LECTURE_OCTETS } from '../src/fsops.ts';
import { PathError, assertNoEscape, resolveInRoot } from '../src/paths.ts';
import { dimensionsValides, MAX_TERMINAUX } from '../src/terminals.ts';
import { deriveProjectKey, signToken, verifyToken } from '../src/token.ts';
import { verifierArgv } from '../src/tasks.ts';

const SECRET = 'secret-maitre-de-test';
const PROJET = 'p-secu';
const CLE = deriveProjectKey(SECRET, PROJET);
const MAINTENANT = Math.floor(Date.now() / 1000);

// iat = émission réelle : les verbes destructeurs refusent un jeton émis avant le démarrage du démon
function jeton(exp = MAINTENANT + 900, p = PROJET, cle = CLE): string {
    return signToken(cle, { p, exp, iat: Math.floor(Date.now() / 1000) });
}

let racine: string;
let dehors: string;
let base: string;
let url: string;
let demon: ReturnType<typeof creerDemon>;

before(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'atelier-secu-'));
    racine = path.join(base, 'projet');
    dehors = path.join(base, 'dehors');
    await mkdir(racine);
    await mkdir(dehors);
    await writeFile(path.join(dehors, 'secret.txt'), 'NE PAS LIRE');
    await writeFile(path.join(racine, 'ok.txt'), 'ok');
    demon = creerDemon({ projectId: PROJET, cle: CLE, racine, taches: [], sortie: () => {} });
    await new Promise<void>((r) => demon.server.listen(0, '127.0.0.1', () => r()));
    const port = (demon.server.address() as { port: number }).port;
    url = `http://127.0.0.1:${port}`;
});

after(async () => {
    await demon.fermer();
});

async function post(chemin: string, corps: unknown, extra: Record<string, string> = {}, j = jeton()) {
    const r = await fetch(url + chemin, {
        method: 'POST',
        headers: { Authorization: `Bearer ${j}`, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(corps),
    });
    return { statut: r.status, corps: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

// ---------- (3) jeton ----------

test('jeton: signature altérée refusée', () => {
    const t = jeton();
    const falsifie = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
    assert.deepEqual(verifyToken(CLE, PROJET, falsifie, MAINTENANT), { ok: false, reason: 'signature' });
});

test('jeton: expiré refusé, valide avant expiration', () => {
    assert.equal(verifyToken(CLE, PROJET, jeton(MAINTENANT - 1), MAINTENANT).ok, false);
    assert.equal(verifyToken(CLE, PROJET, jeton(MAINTENANT + 60), MAINTENANT).ok, true);
});

test('jeton: d un autre projet refusé (même clé)', () => {
    const autre = jeton(MAINTENANT + 900, 'p-autre', CLE);
    assert.deepEqual(verifyToken(CLE, PROJET, autre, MAINTENANT), { ok: false, reason: 'projet' });
});

test('jeton: clé dérivée d un autre projet refusée', () => {
    const cleAutre = deriveProjectKey(SECRET, 'p-autre');
    assert.deepEqual(verifyToken(CLE, PROJET, signToken(cleAutre, { p: PROJET, exp: MAINTENANT + 900 }), MAINTENANT), {
        ok: false,
        reason: 'signature',
    });
});

test('jeton: démon sans jeton ou avec mauvais jeton -> 401', async () => {
    const r = await fetch(url + '/v1/fs/list', { method: 'POST', body: '{"path":"/"}' });
    assert.equal(r.status, 401);
    const m = await post('/v1/fs/list', { path: '/' }, {}, jeton(MAINTENANT - 5));
    assert.equal(m.statut, 401);
});

// ---------- (1) confinement ----------

test('confinement: .. et chemins qui sortent refusés', async () => {
    const f = new Fichiers(racine);
    assert.throws(() => resolveInRoot(racine, '../dehors/secret.txt'), PathError);
    assert.throws(() => resolveInRoot(racine, 'a/../../dehors'), PathError);
    const r = await post('/v1/fs/read', { path: '../dehors/secret.txt' });
    assert.equal(r.statut, 403);
    await assert.rejects(f.lire('../dehors/secret.txt'), PathError);
});

test('confinement: chemin absolu reste sous la racine (jamais /etc)', () => {
    assert.equal(resolveInRoot(racine, '/etc/passwd'), path.join(racine, 'etc/passwd'));
});

test('confinement: lien symbolique sortant refusé en lecture, écriture, renommage, copie, téléchargement', async () => {
    await symlink(path.join(dehors, 'secret.txt'), path.join(racine, 'lien-lecture.txt'));
    await symlink(dehors, path.join(racine, 'lien-dossier'));
    const f = new Fichiers(racine);
    await assert.rejects(f.lire('lien-lecture.txt'), PathError, 'lecture');
    await assert.rejects(f.ecrire('lien-dossier/nouveau.txt', 'pirate'), PathError, 'écriture à travers un lien');
    assert.equal(await readFile(path.join(dehors, 'secret.txt'), 'utf8'), 'NE PAS LIRE');
    await assert.rejects(f.renommer('ok.txt', 'lien-dossier/moved.txt'), PathError, 'renommage');
    await assert.rejects(f.copier('ok.txt', 'lien-dossier/copie.txt'), PathError, 'copie');
    await assert.rejects(f.brut('lien-lecture.txt'), PathError, 'téléchargement');
    assert.deepEqual(await readdir(dehors), ['secret.txt']);
});

test('confinement: assertNoEscape refuse un lien vers l extérieur', async () => {
    await assert.rejects(assertNoEscape(racine, path.join(racine, 'lien-dossier', 'x')), PathError);
});

// ---------- (2) argv, jamais de shell ----------

test('argv: une chaîne n est pas un argv, le shell n est jamais invoqué', async () => {
    const chaine = await post('/v1/exec', { command: 'echo a; echo b' });
    assert.equal(chaine.statut, 400);
    assert.equal(verifierArgv('echo a'), false);
});

test('argv: les métacaractères restent littéraux (pas d enchaînement)', async () => {
    const r = await post('/v1/exec', { argv: ['echo', 'a;echo', '$(id)'] });
    assert.equal(r.statut, 200);
    assert.equal(r.corps.stdout, 'a;echo $(id)\n');
});

test('argv: exécutable avec espace ou argv vide refusé', () => {
    assert.equal(verifierArgv([]), false);
    assert.equal(verifierArgv(['sh -c id']), false);
});

// ---------- (5) nonces et purge ----------

test('fermer: sans nonce refusé (400)', async () => {
    const r = await post('/v1/fermer', {});
    assert.equal(r.statut, 400);
});

test('fs/delete: sans nonce refusé, nonce rejoué refusé (409)', async () => {
    await writeFile(path.join(racine, 'a-supprimer.txt'), 'x');
    const sans = await post('/v1/fs/delete', { path: 'a-supprimer.txt' });
    assert.equal(sans.statut, 400);
    const nonce = 'n'.repeat(20);
    const premier = await post('/v1/fs/delete', { path: 'a-supprimer.txt' }, { 'X-Nonce': nonce });
    assert.equal(premier.statut, 200);
    await writeFile(path.join(racine, 'a-supprimer.txt'), 'x');
    const rejoue = await post('/v1/fs/delete', { path: 'a-supprimer.txt' }, { 'X-Nonce': nonce });
    assert.equal(rejoue.statut, 409);
});

// ---------- (4) bornes ----------

test('bornes: lecture au-delà de la limite refusée (413)', async () => {
    await writeFile(path.join(racine, 'gros.bin'), Buffer.alloc(MAX_LECTURE_OCTETS + 1));
    const r = await post('/v1/fs/read', { path: 'gros.bin' });
    assert.equal(r.statut, 413);
});

test('bornes: écriture au-delà de la limite refusée (413)', async () => {
    const r = await post('/v1/fs/write', { path: 'gros2.txt', content: 'a'.repeat(MAX_LECTURE_OCTETS + 1) });
    assert.equal(r.statut, 413);
});

test('bornes: dimensions de terminal bornées', () => {
    assert.deepEqual(dimensionsValides(-5, 1e9), { cols: 2, rows: 200 });
    assert.deepEqual(dimensionsValides('x', undefined), { cols: 80, rows: 24 });
    assert.ok(MAX_TERMINAUX >= 1 && MAX_TERMINAUX <= 8);
});

function ouvrirWs(): Promise<WebSocket> {
    const ws = new WebSocket(url.replace('http', 'ws') + `/v1/ws?token=${encodeURIComponent(jeton())}`);
    return new Promise((res, rej) => {
        // erreurs de réception (message trop gros, fermeture) : traitées par le test, jamais non gérées
        ws.on('error', () => {});
        ws.once('open', () => res(ws));
        ws.once('error', rej);
    });
}

test('bornes: message WebSocket trop gros -> fermeture', async () => {
    const ws = await ouvrirWs();
    const ferme = new Promise<number>((res) => ws.once('close', (code) => res(code)));
    ws.send('x'.repeat(WS_MESSAGE_MAX + 10));
    const code = await Promise.race([ferme, new Promise<number>((r) => setTimeout(() => r(-1), 3000))]);
    assert.notEqual(code, -1, 'la connexion doit être fermée');
});

test('bornes: débit WebSocket dépassé -> fermeture 1008', async () => {
    const ws = await ouvrirWs();
    const ferme = new Promise<number>((res) => ws.once('close', (code) => res(code)));
    for (let i = 0; i < WS_MESSAGES_PAR_SECONDE + 50; i++) ws.send('{"type":"inconnu"}');
    const code = await Promise.race([ferme, new Promise<number>((r) => setTimeout(() => r(-1), 3000))]);
    assert.equal(code, 1008);
});

test('bornes: nombre de connexions WebSocket limité (503 au-delà)', async () => {
    const ouvertes: WebSocket[] = [];
    for (let i = 0; i < WS_CONNEXIONS_MAX; i++) ouvertes.push(await ouvrirWs());
    const ws = new WebSocket(url.replace('http', 'ws') + `/v1/ws?token=${encodeURIComponent(jeton())}`);
    const issue = await new Promise<string>((res) => {
        ws.once('open', () => res('ouverte'));
        ws.once('error', () => res('refusee'));
        ws.once('unexpected-response', (_req, rep) => res(`http_${rep.statusCode}`));
    });
    assert.equal(issue, 'http_503');
    // Attendre la fermeture effective de chaque socket, jamais un délai fixe (15/12 : un délai fixe est une course sous
    // charge, le test suivant prendrait un 503 sur des connexions pas encore décomptées).
    await Promise.all(ouvertes.map((w) => new Promise<void>((ok) => (w.readyState === WebSocket.CLOSED ? ok() : (w.once('close', () => ok()), w.close())))));
});

test('bornes: nombre de terminaux limité (erreur propre au-delà)', async () => {
    const ws = await ouvrirWs();
    const reponses: Record<string, unknown>[] = [];
    ws.on('message', (d) => reponses.push(JSON.parse(String(d))));
    for (let i = 0; i < MAX_TERMINAUX + 1; i++) ws.send(JSON.stringify({ type: 'term.open', cols: 80, rows: 24 }));
    // Attendre les MAX_TERMINAUX + 1 réponses (borne 15 s), pas un délai fixe : un PTY s'ouvre lentement sous charge.
    const limite = Date.now() + 15_000;
    while (reponses.length < MAX_TERMINAUX + 1 && Date.now() < limite) await new Promise((r) => setTimeout(r, 25));
    const ouverts = reponses.filter((m) => m.type === 'term.opened').length;
    const refus = reponses.filter((m) => m.type === 'error' && m.error === 'trop_de_terminaux').length;
    assert.equal(ouverts, MAX_TERMINAUX);
    assert.equal(refus, 1);
    ws.close();
});

// Dernier : /purger ferme le démon (le serveur ne répond plus ensuite).
test('purger: purge la racine, jamais le contenu hors racine visé par un lien', async () => {
    const r = await post('/v1/purger', {}, { 'X-Nonce': 'purge-nonce-0123456789' });
    assert.equal(r.statut, 200);
    assert.deepEqual(await readdir(racine), []);
    assert.equal(await readFile(path.join(dehors, 'secret.txt'), 'utf8'), 'NE PAS LIRE');
});
