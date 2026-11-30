/**
 * CORS du démon : l'éditeur Builder (autre domaine) l'appelle avec l'en-tête Authorization, donc avec un preflight.
 * Le 30/11, sans aucun en-tête CORS, chaque lecture de fichier de l'éditeur échouait (« blocked by CORS policy »).
 * Seules les origines configurées sont servies ; une erreur garde l'en-tête pour rester lisible par le navigateur.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';

import { creerDemon } from '../src/app.ts';

const EDITEUR = 'https://builder.example.test';
let racine: string;
let demon: ReturnType<typeof creerDemon>;
let base: string;

before(async () => {
    racine = await mkdtemp(path.join(tmpdir(), 'cors-'));
    demon = creerDemon({
        projectId: '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c',
        cle: 'cle-de-test',
        racine,
        taches: [],
        origines: [EDITEUR],
        sortie: () => undefined,
    });
    await new Promise<void>((r) => demon.server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(demon.server.address() as AddressInfo).port}`;
});

after(async () => {
    await demon.fermer();
    await rm(racine, { recursive: true, force: true });
});

test('preflight de l éditeur : 204, origine, méthodes et en-têtes autorisés (Authorization, X-Nonce)', async () => {
    const r = await fetch(`${base}/v1/fs/list`, {
        method: 'OPTIONS',
        headers: {
            Origin: EDITEUR,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        },
    });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), EDITEUR);
    assert.match(r.headers.get('access-control-allow-headers') ?? '', /Authorization/);
    assert.match(r.headers.get('access-control-allow-headers') ?? '', /X-Nonce/);
    assert.match(r.headers.get('access-control-allow-methods') ?? '', /POST/);
});

test('preflight d une autre origine : 403, aucun en-tête CORS', async () => {
    const r = await fetch(`${base}/v1/fs/list`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://malveillant.example.test',
            'Access-Control-Request-Method': 'POST',
        },
    });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('/health depuis l éditeur : lisible (origine renvoyée)', async () => {
    const r = await fetch(`${base}/health`, { headers: { Origin: EDITEUR } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), EDITEUR);
});

test('jeton refusé : 401 lisible par l éditeur (pas un échec CORS), le jeton reste exigé', async () => {
    const r = await fetch(`${base}/v1/fs/list`, {
        method: 'POST',
        headers: {
            Origin: EDITEUR,
            Authorization: 'Bearer faux',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: '.' }),
    });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('access-control-allow-origin'), EDITEUR);
});

test('/health n est pas une activité (la sonde de Nomad ne garde pas l atelier en vie) ; un autre appel l est', async () => {
    const avant = demon.dernierAppel();
    await new Promise((r) => setTimeout(r, 30));
    await fetch(`${base}/health`);
    assert.equal(demon.dernierAppel(), avant);
    await fetch(`${base}/v1/fs/list`, { method: 'POST', body: '{}' });
    assert.ok(demon.dernierAppel() > avant);
});
