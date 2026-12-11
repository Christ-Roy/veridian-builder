import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Lecture du source (pas d'import : proxy.ts tire la session et l'environnement). Le matcher est une constante littérale.
const source = readFileSync(path.join(import.meta.dir, '../../src/proxy.ts'), 'utf8');
const matcher = source.slice(source.indexOf('matcher:'));

describe('proxy : les fichiers statiques des sites publiés passent par la réécriture', () => {
    // 11/12 : le matcher excluait _next/static ; CSS et JS d'un site publié tombaient sur les fichiers de Builder (404),
    // la vitrine s'affichait sans style.
    test('le matcher n exclut ni _next/static ni _next/image', () => {
        expect(matcher).not.toMatch(/\?!\s*_next\/static/);
        expect(matcher).not.toMatch(/\?!.*_next\/image/);
        expect(matcher).toMatch(/'\/:chemin\*'/);
    });
    test('les statiques de Builder restent servis sans relire la session', () => {
        expect(source).toMatch(/STATIQUE_BUILDER = \/\^\\\/\(_next\\\/static/);
    });
});
