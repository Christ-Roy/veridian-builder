import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { comparerVersions, mettreAJourGabarit } from '../src/gabarit.ts';

async function paquet(nm: string, nom: string, version: string, fichiers: Record<string, string> = {}) {
    const d = path.join(nm, nom);
    await mkdir(d, { recursive: true });
    await writeFile(path.join(d, 'package.json'), JSON.stringify({ name: nom, version }));
    for (const [f, c] of Object.entries(fichiers)) await writeFile(path.join(d, f), c);
}

async function arbre(versionProjet: string) {
    const base = await mkdtemp(path.join(tmpdir(), 'gabarit-'));
    const gabarit = path.join(base, 'gabarit');
    const projet = path.join(base, 'projet');
    await mkdir(path.join(gabarit, 'node_modules'), { recursive: true });
    await writeFile(
        path.join(gabarit, 'package.json'),
        JSON.stringify({ dependencies: { next: '15.5.29', react: '19.1.10' }, devDependencies: { tailwindcss: '4.3.5' } }),
    );
    await paquet(path.join(gabarit, 'node_modules'), 'tailwindcss', '4.3.5');
    await paquet(path.join(gabarit, 'node_modules'), 'next', '15.5.29', { 'neuf.js': 'n' });
    await paquet(path.join(gabarit, 'node_modules'), '@next/env', '15.5.29');
    await paquet(path.join(gabarit, 'node_modules'), 'react', '19.1.10');
    await mkdir(path.join(projet, 'node_modules'), { recursive: true });
    await writeFile(
        path.join(projet, 'package.json'),
        JSON.stringify({
            name: 'site',
            dependencies: { next: versionProjet, react: '19.1.1', dayjs: '^1.11.0' },
            devDependencies: { tailwindcss: '4.1.13' },
        }),
    );
    await paquet(path.join(projet, 'node_modules'), 'next', versionProjet, { 'perime.js': 'p' });
    await paquet(path.join(projet, 'node_modules'), '@next/env', versionProjet);
    await paquet(path.join(projet, 'node_modules'), 'react', '19.1.1');
    await paquet(path.join(projet, 'node_modules'), 'dayjs', '1.11.13');
    await paquet(path.join(projet, 'node_modules'), 'tailwindcss', '4.1.13');
    return { gabarit, projet };
}

const version = async (projet: string, nom: string) =>
    (JSON.parse(await readFile(path.join(projet, 'node_modules', nom, 'package.json'), 'utf8')) as { version: string }).version;

test('comparerVersions', () => {
    assert.equal(comparerVersions('15.5.4', '15.5.29'), -1);
    assert.equal(comparerVersions('15.5.29', '15.5.29'), 0);
    assert.equal(comparerVersions('16.0.0', '15.5.29'), 1);
    assert.equal(comparerVersions('^15.5.4', '15.5.29'), -1);
    assert.equal(comparerVersions('latest', '15.5.29'), null);
});

test('projet sur un gabarit ancien : paquets du gabarit montés, ceux de l utilisateur intacts, package.json suivi', async () => {
    // 11/12 : chaque projet gardait next 15.5.4 (failles critiques) malgré le gabarit monté en 15.5.29.
    const { gabarit, projet } = await arbre('15.5.4');
    const r = await mettreAJourGabarit(projet, gabarit);
    assert.deepEqual(
        r.montees.map((m) => `${m.nom} ${m.avant}->${m.apres}`).sort(),
        ['next 15.5.4->15.5.29', 'react 19.1.1->19.1.10', 'tailwindcss 4.1.13->4.3.5'],
    );
    assert.equal(await version(projet, 'next'), '15.5.29');
    assert.equal(await version(projet, '@next/env'), '15.5.29');
    assert.equal(existsSync(path.join(projet, 'node_modules/next/perime.js')), false, 'aucun fichier périmé ne reste');
    assert.equal(await version(projet, 'dayjs'), '1.11.13', 'paquet ajouté par l utilisateur intact');
    const pj = JSON.parse(await readFile(path.join(projet, 'package.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(pj, {
        name: 'site',
        dependencies: { next: '15.5.29', react: '19.1.10', dayjs: '^1.11.0' },
        devDependencies: { tailwindcss: '4.3.5' },
    });
    // Second démarrage : plus rien à faire.
    assert.deepEqual((await mettreAJourGabarit(projet, gabarit)).montees, []);
});

test('majeure changée par l utilisateur : rien n est touché (le gabarit le ferait redescendre)', async () => {
    const { gabarit, projet } = await arbre('16.1.0');
    const r = await mettreAJourGabarit(projet, gabarit);
    assert.deepEqual(r.divergentes, ['next']);
    assert.deepEqual(r.montees, []);
    assert.equal(await version(projet, 'next'), '16.1.0');
    assert.equal(await version(projet, 'react'), '19.1.1');
});
