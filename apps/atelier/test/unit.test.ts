import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { Fichiers } from '../src/fsops.ts';
import { assertNoEscape, PathError, resolveInRoot } from '../src/paths.ts';
import { deriveProjectKey, signToken, verifyToken } from '../src/token.ts';
import { estExclu } from '../src/watch.ts';

const KEY = deriveProjectKey('secret-maitre-de-test', 'p1');
const NOW = 1_000_000;

test('jeton valide pour son projet', () => {
    const t = signToken(KEY, { p: 'p1', exp: NOW + 900 });
    assert.equal(verifyToken(KEY, 'p1', t, NOW).ok, true);
});

test('jeton expiré refusé', () => {
    const t = signToken(KEY, { p: 'p1', exp: NOW - 1 });
    assert.deepEqual(verifyToken(KEY, 'p1', t, NOW), { ok: false, reason: 'expire' });
});

test('jeton d un autre projet refusé', () => {
    const t = signToken(KEY, { p: 'p2', exp: NOW + 900 });
    assert.deepEqual(verifyToken(KEY, 'p1', t, NOW), { ok: false, reason: 'projet' });
});

test('signature altérée refusée', () => {
    const t = signToken(KEY, { p: 'p1', exp: NOW + 900 });
    const falsifie = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
    assert.deepEqual(verifyToken(KEY, 'p1', falsifie, NOW), { ok: false, reason: 'signature' });
});

test('clé d un autre projet refusée', () => {
    const autre = deriveProjectKey('secret-maitre-de-test', 'p9');
    const t = signToken(autre, { p: 'p1', exp: NOW + 900 });
    assert.deepEqual(verifyToken(KEY, 'p1', t, NOW), { ok: false, reason: 'signature' });
});

test('chemin qui sort de la racine refusé', () => {
    assert.throws(() => resolveInRoot('/ws', '../etc/passwd'), PathError);
    assert.throws(() => resolveInRoot('/ws', 'a/../../x'), PathError);
    assert.equal(resolveInRoot('/ws', '/src/a.ts'), '/ws/src/a.ts');
});

test('lien symbolique hors racine refusé', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'atelier-'));
    const racine = path.join(base, 'ws');
    const externe = path.join(base, 'externe');
    await mkdir(racine);
    await mkdir(externe);
    await symlink(externe, path.join(racine, 'lien'));
    await assert.rejects(assertNoEscape(racine, path.join(racine, 'lien', 'f.txt')), PathError);
});

test('écriture, lecture, liste, renommage, suppression', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'atelier-'));
    const f = new Fichiers(racine);
    await f.ecrire('src/a.txt', 'bonjour');
    assert.equal((await f.lire('src/a.txt')).content, 'bonjour');
    assert.ok((await f.lister('src')).files.some((e) => e.name === 'a.txt'));
    await f.renommer('src/a.txt', 'src/b.txt');
    assert.equal((await f.statistiques('src/b.txt')).type, 'file');
    await f.supprimer('src/b.txt');
    await assert.rejects(f.statistiques('src/b.txt'));
});

test('écriture atomique : nouveau fichier renommé en place, aucun fichier temporaire laissé', async () => {
    // 11/12 : écrit en place, un fichier était relu à moitié écrit par le serveur de dev (« Unexpected eof »).
    const racine = await mkdtemp(path.join(tmpdir(), 'atelier-'));
    const f = new Fichiers(racine);
    await f.ecrire('app/page.tsx', 'export default function A() { return null; }');
    const avant = (await stat(path.join(racine, 'app/page.tsx'))).ino;
    await f.ecrire('app/page.tsx', 'export default function B() { return null; }');
    const apres = (await stat(path.join(racine, 'app/page.tsx'))).ino;
    assert.notEqual(apres, avant, 'le contenu doit arriver par renommage, jamais par réécriture du fichier ouvert');
    assert.equal((await f.lire('app/page.tsx')).content, 'export default function B() { return null; }');
    assert.deepEqual((await readdir(path.join(racine, 'app'))).sort(), ['page.tsx']);
});

test('gabarit de projet : Next hors des versions vulnérables connues (>= 15.5.29 sur la branche 15)', async () => {
    // 11/12 : le gabarit épinglait next 15.5.4 (4 failles critiques, 10 graves) ; il tourne dans chaque atelier, joignable
    // par l'aperçu public, et construit chaque site publié.
    const gabarit = JSON.parse(await readFile(new URL('../template/package.json', import.meta.url), 'utf8')) as {
        dependencies: Record<string, string>;
    };
    const [a, b, c] = gabarit.dependencies.next!.replace(/^[^\d]*/, '').split('.').map(Number) as [number, number, number];
    assert.ok(a > 15 || (a === 15 && (b > 5 || (b === 5 && c >= 29))), `next ${gabarit.dependencies.next} dans une version vulnérable`);
});

test('base64 aller-retour sans altération', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'atelier-'));
    const f = new Fichiers(racine);
    const octets = Buffer.from([0, 255, 10, 13, 200]);
    await f.ecrire('img.bin', octets.toString('base64'), 'base64');
    assert.deepEqual(await readFile(path.join(racine, 'img.bin')), octets);
});

test('exclusions par segment de chemin', () => {
    const ex = ['node_modules', '.next', '.git'];
    assert.equal(estExclu('app/.page.tsx.12.abc.veridian-tmp', ex), true, 'fichier temporaire d une écriture atomique');
    assert.equal(estExclu('node_modules/x/y.js', ex), true);
    assert.equal(estExclu('app/.next/cache', ex), true);
    assert.equal(estExclu('app/page.tsx', ex), false);
});

test('purge vide la racine sans la supprimer', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'atelier-'));
    await writeFile(path.join(racine, 'x.txt'), '1');
    await mkdir(path.join(racine, 'd'));
    await new Fichiers(racine).purgerRacine();
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual(await readdir(racine), []);
});
