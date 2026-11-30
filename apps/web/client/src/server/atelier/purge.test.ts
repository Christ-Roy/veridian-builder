import { describe, expect, test } from 'bun:test';

import type { LignePurge } from './purge';
import { ateliersAPurger, purgerAteliers } from './purge';

const A = '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c';
const B = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('ateliers a purger apres suppression d un projet', () => {
    test('garde les UUID distincts, ecarte vides, null et formes etrangeres', () => {
        expect(ateliersAPurger([A, '', null, undefined, A, B, '../etc', A.toUpperCase()])).toEqual([
            A,
            B,
        ]);
    });

    test('dispatche chaque atelier et journalise une ligne par projet', async () => {
        const purges: string[] = [];
        const journal: LignePurge[] = [];
        await purgerAteliers(
            { purger: async (p) => (purges.push(p), `builder-purge/dispatch-${p}`) },
            [A, B, ''],
            (l) => journal.push(l),
        );
        expect(purges).toEqual([A, B]);
        expect(journal.map((l) => l.code)).toEqual(['dispatche', 'dispatche']);
    });

    test('un echec de purge ne coupe ni les suivantes ni la suppression : il est journalise en echec', async () => {
        const journal: LignePurge[] = [];
        const lignes = await purgerAteliers(
            {
                purger: async (p) => {
                    if (p === A) throw new Error('Nomad : purge a répondu 500');
                    return 'ok';
                },
            },
            [A, B],
            (l) => journal.push(l),
        );
        expect(lignes).toEqual([
            { tag: 'atelier-purge', code: 'echec', projet: A, msg: 'Nomad : purge a répondu 500' },
            { tag: 'atelier-purge', code: 'dispatche', projet: B, job: 'ok' },
        ]);
        expect(journal).toHaveLength(2);
    });

    test('sans atelier configure : rien', async () => {
        expect(await purgerAteliers(null, [A])).toEqual([]);
    });
});
