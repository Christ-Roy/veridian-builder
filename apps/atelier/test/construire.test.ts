/**
 * Publication par l'atelier (07/12) : la construction se fait dans une copie hors de la racine surveillée, avec une
 * config Next d'export, et une seule construction tourne à la fois.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
    Constructeur,
    configExport,
    ErreurConstruction,
    preparerCopie,
    TAS_CONSTRUCTION_MO,
    type Executer,
} from '../src/construire.ts';

async function projet(config = 'next.config.mjs'): Promise<string> {
    const r = await mkdtemp(path.join(tmpdir(), 'projet-'));
    await mkdir(path.join(r, 'app'));
    await writeFile(path.join(r, 'app', 'page.tsx'), 'export default function P() { return null; }');
    await writeFile(path.join(r, config), 'export default { reactStrictMode: true };');
    for (const d of ['node_modules/next', '.next/cache', '.git', 'out']) await mkdir(path.join(r, d), { recursive: true });
    return r;
}

test('copie : sources copiées, node_modules en lien, .next/.git/out exclus, config enveloppée', async () => {
    const r = await projet();
    const base = await mkdtemp(path.join(tmpdir(), 'base-'));
    const c = await preparerCopie(r, base);
    assert.ok(c.startsWith(base), 'la copie est hors de la racine du projet');
    const entrees = (await readdir(c)).sort();
    assert.deepEqual(entrees, ['app', 'next.config.mjs', 'next.config.original.mjs', 'node_modules']);
    assert.ok((await lstat(path.join(c, 'node_modules'))).isSymbolicLink());
    const config = await readFile(path.join(c, 'next.config.mjs'), 'utf8');
    assert.match(config, /output: 'export'/);
    assert.match(config, /from '\.\/next\.config\.original\.mjs'/);
    assert.ok(!existsSync(path.join(r, 'next.config.original.mjs')), 'la racine du projet n est pas touchée');
});

test('config TypeScript : refus clair, pas de construction à moitié', async () => {
    const r = await projet('next.config.ts');
    await assert.rejects(preparerCopie(r), (e: unknown) => e instanceof ErreurConstruction && e.code === 'config_ts_non_geree');
});

test('dépendances absentes : refus clair', async () => {
    const r = await projet();
    await (await import('node:fs/promises')).rm(path.join(r, 'node_modules'), { recursive: true });
    await assert.rejects(preparerCopie(r), (e: unknown) => e instanceof ErreurConstruction && e.code === 'dependances_absentes');
});

test('construction : sortie gardée si next build réussit, refus si une autre tourne', async () => {
    const r = await projet();
    // Signal de démarrage, jamais une attente fixe : le 15/12, un premier passage à froid copiait le projet en plus de
    // 50 ms, `liberer()` partait avant que next build (simulé) ait posé sa promesse, la boucle se vidait et Node annulait
    // ce test et les trois suivants (« Promise resolution is still pending »).
    let liberer: () => void = () => undefined;
    let demarre: () => void = () => undefined;
    const enCours = new Promise<void>((ok) => (demarre = ok));
    const executer: Executer = async (cwd) => {
        const fin = new Promise<void>((ok) => (liberer = ok));
        demarre();
        await fin;
        await mkdir(path.join(cwd, 'out'));
        await writeFile(path.join(cwd, 'out', 'index.html'), '<h1>ok</h1>');
        return { exitCode: 0, stdout: 'ok', stderr: '', timedOut: false };
    };
    const c = new Constructeur(r, executer, {}, await mkdtemp(path.join(tmpdir(), 'base-')));
    const premiere = c.construire();
    await enCours;
    await assert.rejects(c.construire(), (e: unknown) => e instanceof ErreurConstruction && e.code === 'construction_en_cours');
    liberer();
    await premiere;
    assert.ok(c.sortie && existsSync(path.join(c.sortie, 'index.html')));
});

test('échec de next build : journaux rendus, aucune sortie gardée', async () => {
    const r = await projet();
    const executer: Executer = async () => ({ exitCode: 1, stdout: '', stderr: 'Type error: x', timedOut: false });
    const c = new Constructeur(r, executer, {}, await mkdtemp(path.join(tmpdir(), 'base-')));
    await assert.rejects(c.construire(), (e: unknown) => e instanceof ErreurConstruction && e.message.includes('Type error'));
    assert.equal(c.sortie, null);
});

test('config d export : objet ou fonction du projet, images non optimisées, sobre en mémoire', () => {
    const t = configExport('next.config.original.mjs');
    assert.match(t, /typeof base === 'function'/);
    assert.match(t, /unoptimized: true/);
    // 08/12 : OOM de l'atelier au premier export en prod (construction complète à côté du serveur de dev).
    assert.match(t, /ignoreBuildErrors: true/);
    assert.match(t, /ignoreDuringBuilds: true/);
    assert.match(t, /cpus: 1, workerThreads: false/);
});

test('construction de publication : tas Node plafonné', async () => {
    const r = await projet();
    let envVu: NodeJS.ProcessEnv = {};
    const executer: Executer = async (cwd, _argv, env) => {
        envVu = env;
        await mkdir(path.join(cwd, 'out'));
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
    };
    await new Constructeur(r, executer, {}, await mkdtemp(path.join(tmpdir(), 'base-'))).construire();
    assert.equal(envVu.NODE_OPTIONS, `--max-old-space-size=${TAS_CONSTRUCTION_MO}`);
});
