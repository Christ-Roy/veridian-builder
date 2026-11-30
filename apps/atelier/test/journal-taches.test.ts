/**
 * Journal des tâches sur stdout : au démarrage et à l'arrêt d'une tâche (`dev`), une ligne JSON. Sur arrêt non volontaire,
 * les 20 dernières lignes de sortie sont jointes. Sans ce journal, un `next dev` qui plante est invisible de l'extérieur.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TacheLongue } from '../src/tasks.ts';

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('journal : démarrage puis arrêt non volontaire (code et 20 dernières lignes)', async () => {
    const lignes: Record<string, unknown>[] = [];
    const tache = new TacheLongue(
        { nom: 'dev', argv: ['sh', '-c', 'echo bonjour-dev; exit 3'] },
        '/tmp',
        process.env,
        (l) => lignes.push(l),
    );
    tache.demarrer();
    for (let i = 0; i < 50 && !lignes.some((l) => l.etat === 'arretee'); i++) await attendre(100);
    const demarree = lignes.find((l) => l.etat === 'demarree');
    const arretee = lignes.find((l) => l.etat === 'arretee');
    assert.ok(demarree, 'aucune ligne de démarrage');
    assert.equal(demarree.evenement, 'tache');
    assert.equal(demarree.tag, 'atelier');
    assert.equal(demarree.nom, 'dev');
    assert.ok(arretee, 'aucune ligne d arrêt');
    assert.equal(arretee.code, 3);
    assert.ok(Array.isArray(arretee.lignes) && (arretee.lignes as string[]).join('\n').includes('bonjour-dev'));
});

test('journal : arrêt volontaire = code seulement, sans sortie jointe', async () => {
    const lignes: Record<string, unknown>[] = [];
    const tache = new TacheLongue(
        { nom: 'dev', argv: ['sh', '-c', 'echo marque; sleep 30'] },
        '/tmp',
        process.env,
        (l) => lignes.push(l),
    );
    tache.demarrer();
    await attendre(500);
    await tache.arreter();
    const arretee = lignes.find((l) => l.etat === 'arretee');
    assert.ok(arretee, 'aucune ligne d arrêt volontaire');
    assert.equal(arretee.lignes, undefined);
});
