/**
 * Clé du projet lue depuis un fichier (payload de dispatch Nomad : local/atelier-cle), sans shell.
 * ATELIER_KEY reste prioritaire ; sans lui, ATELIER_KEY_FILE est lu ; un fichier vide ou absent refuse.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { lireCle } from '../src/cle.ts';

let dossier = '';
before(async () => {
    dossier = await mkdtemp(path.join(tmpdir(), 'atelier-cle-'));
});
after(async () => {
    await rm(dossier, { recursive: true, force: true });
});

test('ATELIER_KEY posée : utilisée telle quelle', async () => {
    assert.equal(await lireCle({ ATELIER_KEY: 'abc123' }), 'abc123');
});

test('ATELIER_KEY_FILE : la clé est lue dans le fichier, sans retour à la ligne', async () => {
    const f = path.join(dossier, 'cle-ok');
    await writeFile(f, 'deadbeef'.repeat(8) + '\n');
    assert.equal(await lireCle({ ATELIER_KEY_FILE: f }), 'deadbeef'.repeat(8));
});

test('fichier vide : refus explicite, jamais une clé vide', async () => {
    const f = path.join(dossier, 'cle-vide');
    await writeFile(f, '\n');
    await assert.rejects(lireCle({ ATELIER_KEY_FILE: f }), /clé vide/);
});

test('ni ATELIER_KEY ni fichier : refus avec le nom de la variable', async () => {
    await assert.rejects(lireCle({}), /variable manquante : ATELIER_KEY/);
});

test('fichier absent : refus, pas de clé par défaut', async () => {
    await assert.rejects(lireCle({ ATELIER_KEY_FILE: path.join(dossier, 'inexistant') }));
});
