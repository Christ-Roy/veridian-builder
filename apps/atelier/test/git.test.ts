/**
 * Historique du tour (git) du démon : commit, liste, fichiers modifiés, annulation par revert. Sur un démon réel (HTTP).
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { creerDemon } from '../src/app.ts';
import { messageValide, shaValide } from '../src/git.ts';
import { deriveProjectKey, signToken } from '../src/token.ts';

const SECRET = 'secret-maitre-de-test-git';
const PROJET = 'p-git';
const CLE = deriveProjectKey(SECRET, PROJET);

function jeton(): string {
    const maintenant = Math.floor(Date.now() / 1000);
    return signToken(CLE, { p: PROJET, exp: maintenant + 900, iat: maintenant });
}

let url: string;
let demon: ReturnType<typeof creerDemon>;

before(async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'atelier-git-'));
    const racine = path.join(base, 'projet');
    await mkdir(racine);
    demon = creerDemon({ projectId: PROJET, cle: CLE, racine, taches: [], sortie: () => {} });
    await new Promise<void>((r) => demon.server.listen(0, '127.0.0.1', () => r()));
    url = `http://127.0.0.1:${(demon.server.address() as { port: number }).port}`;
});

after(async () => {
    await demon.fermer();
});

async function post(chemin: string, corps: unknown, avecJeton = true) {
    const r = await fetch(url + chemin, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(avecJeton ? { Authorization: `Bearer ${jeton()}` } : {}) },
        body: JSON.stringify(corps),
    });
    return { statut: r.status, corps: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

async function ecrire(chemin: string, contenu: string) {
    return post('/v1/fs/write', { path: chemin, content: contenu });
}

test('les routes git exigent un jeton', async () => {
    const r = await post('/v1/git/historique', {}, false);
    assert.equal(r.statut, 401);
});

test('un message de commit vide ou trop long est refusé', async () => {
    assert.equal((await post('/v1/git/commit', { message: '' })).statut, 400);
    assert.equal((await post('/v1/git/commit', { message: 'x'.repeat(201) })).statut, 400);
    assert.equal((await post('/v1/git/commit', {})).statut, 400);
});

test('un SHA mal formé est refusé (fichiers, restaurer)', async () => {
    assert.equal((await post('/v1/git/fichiers', { de: '--output=/etc/x', a: 'abc1234' })).statut, 400);
    assert.equal((await post('/v1/git/restaurer', { sha: 'HEAD' })).statut, 400);
});

test('commit, fichiers modifiés, annulation par revert', async () => {
    assert.equal((await ecrire('a.txt', 'un\n')).statut, 200);
    const c1 = await post('/v1/git/commit', { message: 'tour : début' });
    assert.equal(c1.statut, 200);
    const sha1 = c1.corps.sha as string;
    assert.ok(shaValide(sha1));

    assert.equal((await ecrire('b.txt', 'deux\n')).statut, 200);
    const c2 = await post('/v1/git/commit', { message: 'tour : fin' });
    const sha2 = c2.corps.sha as string;

    const f = await post('/v1/git/fichiers', { de: sha1, a: sha2 });
    assert.equal(f.statut, 200);
    assert.deepEqual(f.corps.fichiers, ['b.txt']);

    const annule = await post('/v1/git/restaurer', { sha: sha2 });
    assert.equal(annule.statut, 200);
    const h = await post('/v1/git/historique', {});
    const commits = h.corps.commits as { sujet: string }[];
    assert.equal(commits[0]!.sujet.startsWith('Revert'), true);
    const fichiersApres = await post('/v1/fs/list', { path: '.' });
    const noms = (fichiersApres.corps.files as { name: string }[]).map((x) => x.name);
    assert.equal(noms.includes('b.txt'), false, 'b.txt doit disparaître après annulation du tour');
    assert.equal(noms.includes('a.txt'), true);
});

test('les dépendances et sorties de build ne sont jamais commitées', async () => {
    assert.equal((await ecrire('node_modules/lib.js', 'x')).statut, 200);
    assert.equal((await ecrire('src.ts', 'y')).statut, 200);
    const c = await post('/v1/git/commit', { message: 'tour : src seulement' });
    const sha = c.corps.sha as string;
    const avant = (await post('/v1/git/historique', {})).corps.commits as { sha: string }[];
    const precedent = avant[1]!.sha;
    const f = await post('/v1/git/fichiers', { de: precedent, a: sha });
    assert.deepEqual(f.corps.fichiers, ['src.ts']);
});

test('une annulation en conflit est refusée et ne laisse rien à moitié', async () => {
    assert.equal((await ecrire('c.txt', '1\n')).statut, 200);
    const base = (await post('/v1/git/commit', { message: 'c1' })).corps.sha as string;
    assert.equal((await ecrire('c.txt', '2\n')).statut, 200);
    const milieu = (await post('/v1/git/commit', { message: 'c2' })).corps.sha as string;
    assert.equal((await ecrire('c.txt', '3\n')).statut, 200);
    await post('/v1/git/commit', { message: 'c3' });
    const r = await post('/v1/git/restaurer', { sha: milieu });
    assert.equal(r.statut, 409);
    assert.equal(r.corps.error, 'conflit');
    void base;
});

test('messageValide retire les caractères de contrôle', () => {
    assert.equal(messageValide('a\u0000b\nc'), 'a b c');
    assert.equal(messageValide('   '), null);
    assert.equal(messageValide(42), null);
});
