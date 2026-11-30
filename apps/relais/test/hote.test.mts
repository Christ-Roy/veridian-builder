import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cibleDeHote } from '../src/hote.mts';

const U = '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c';
const D = 'agence-veridian.fr';

test('p- va vers l aperçu, a- vers le démon, sur le domaine d aperçu', () => {
    assert.deepEqual(cibleDeHote(`p-${U}.${D}`, D), { kind: 'apercu', projet: U });
    assert.deepEqual(cibleDeHote(`a-${U}.${D}`, D), { kind: 'demon', projet: U });
});

test('le port et la casse de l hôte sont tolérés', () => {
    assert.deepEqual(cibleDeHote(`P-${U.toUpperCase()}.${D.toUpperCase()}:443`, D), { kind: 'apercu', projet: U });
});

test('hôte refusé : autre domaine, sous-domaine parasite, préfixe inconnu, sans préfixe, absent', () => {
    const refus = [
        `p-${U}.veridian.site`,
        `p-${U}.${D}.evil.com`,
        `p-${U}.x.${D}`,
        `x-${U}.${D}`,
        `${U}.${D}`,
        `p-${U}${D}`,
        `p-${U}.${D}.`,
        '',
        undefined,
    ];
    for (const hote of refus) assert.equal(cibleDeHote(hote, D), null, String(hote));
});

test('identifiant de projet mal formé refusé : seul un UUID est un projet', () => {
    const mal = ['abc', 'projet-test-1', `${U}0`, U.replaceAll('-', ''), `${U}/..`, `${U}%0a`, `${U}.x`];
    for (const id of mal) assert.equal(cibleDeHote(`p-${id}.${D}`, D), null, id);
});
