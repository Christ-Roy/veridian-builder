/**
 * Autostart : la tâche `dev` est lancée au démarrage du démon quand la liste `autostart` la nomme (ATELIER_AUTOSTART=1).
 * Sans liste, rien ne se lance. Mesuré par un fichier écrit par la tâche (aucune lecture de process interne).
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { creerDemon } from '../src/app.ts';

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));
const existe = (f: string) => stat(f).then(() => true, () => false);

test('autostart : la tâche dev nommée est lancée à la création du démon', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'autostart-'));
    try {
        const demon = creerDemon({
            projectId: '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c',
            cle: 'cle-de-test',
            racine,
            taches: [{ nom: 'dev', argv: ['sh', '-c', 'echo lance > marque.txt; sleep 30'] }],
            autostart: ['dev'],
            sortie: () => undefined,
        });
        let vu = false;
        for (let i = 0; i < 40 && !vu; i++) {
            vu = await existe(path.join(racine, 'marque.txt'));
            if (!vu) await attendre(100);
        }
        await demon.fermer();
        assert.equal(vu, true, 'la tâche dev aurait dû démarrer sans action');
    } finally {
        await rm(racine, { recursive: true, force: true });
    }
});

test('sans autostart : la tâche dev ne démarre pas toute seule', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'autostart-'));
    try {
        const demon = creerDemon({
            projectId: '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c',
            cle: 'cle-de-test',
            racine,
            taches: [{ nom: 'dev', argv: ['sh', '-c', 'echo lance > marque.txt; sleep 30'] }],
            sortie: () => undefined,
        });
        await attendre(1500);
        await demon.fermer();
        assert.equal(await existe(path.join(racine, 'marque.txt')), false);
    } finally {
        await rm(racine, { recursive: true, force: true });
    }
});

test('env fixé : la tâche dev reçoit NEXT_TELEMETRY_DISABLED=1 (pas de télémétrie Next vers l extérieur)', async () => {
    const racine = await mkdtemp(path.join(tmpdir(), 'autostart-'));
    try {
        const demon = creerDemon({
            projectId: '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c',
            cle: 'cle-de-test',
            racine,
            taches: [{ nom: 'dev', argv: ['sh', '-c', 'echo "$NEXT_TELEMETRY_DISABLED" > env.txt; sleep 30'] }],
            autostart: ['dev'],
            sortie: () => undefined,
        });
        let contenu = '';
        for (let i = 0; i < 40 && contenu === ''; i++) {
            contenu = await readFile(path.join(racine, 'env.txt'), 'utf8').catch(() => '');
            if (contenu === '') await attendre(100);
        }
        await demon.fermer();
        assert.equal(contenu.trim(), '1');
    } finally {
        await rm(racine, { recursive: true, force: true });
    }
});
