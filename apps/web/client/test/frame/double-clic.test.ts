/**
 * Garde : le double-clic sur l'aperçu édite sur place (texte) ou remplace l'image, il n'ouvre PAS le code. L'amont
 * d'Onlook (#2883, 09/2025) l'avait remplacé par l'ouverture du code ; Robert cliquait un titre et tombait dans le
 * code (07/12/2026). La preuve navigateur est le parcours `PARCOURS_INLINE=1`.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const source = readFileSync(
    path.resolve(import.meta.dir, '../../src/app/project/[id]/_components/canvas/frame/gesture.tsx'),
    'utf8',
);
const debut = source.indexOf('case MouseAction.DOUBLE_CLICK:');
const bloc = source.slice(debut, source.indexOf('break;\n                }', debut) + 6);

describe('double-clic sur l aperçu', () => {
    test('le bloc du double-clic existe', () => {
        expect(debut).toBeGreaterThan(0);
    });
    test('texte : édition sur place, jamais le code', () => {
        expect(bloc).toContain('editorEngine.text.start(');
        expect(bloc).not.toContain('openCodeBlock');
    });
    test('image : le choix d un fichier la remplace', () => {
        expect(bloc).toContain("tagName.toLowerCase() === 'img'");
        expect(bloc).toContain('choixImage.current?.click()');
        expect(source).toContain('editorEngine.image.remplacerParFichier(');
    });
});

describe('image remplacée', () => {
    test('garde sa taille et son texte alternatif dans le code', async () => {
        const { attributsImage } = await import('../../src/components/store/editor/code/insert');
        expect(
            attributsImage({
                src: '/parcours-image.png',
                alt: 'Logo',
                width: '96',
                height: '96',
                'data-oid': 'x',
                style: 'color: red',
            }),
        ).toEqual({ src: '/parcours-image.png', alt: 'Logo', width: '96', height: '96' });
    });
});
