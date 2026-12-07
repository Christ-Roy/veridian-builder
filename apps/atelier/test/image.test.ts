/**
 * Garde de l'image de l'atelier. Le 30/11, `next dev` mourait au démarrage dans chaque atelier (« It looks like you're
 * trying to use TypeScript but do not have the required package(s) installed ») : l'image pose NODE_ENV=production,
 * et `npm install` omet alors les devDependencies du gabarit (typescript, tailwindcss, @types). L'aperçu restait en 502.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const racine = join(import.meta.dirname, '..');
const dockerfile = readFileSync(join(racine, 'Dockerfile'), 'utf8');
const gabarit = JSON.parse(readFileSync(join(racine, 'template', 'package.json'), 'utf8')) as {
    devDependencies?: Record<string, string>;
};

test('le gabarit déclare ce que next dev exige pour un projet TypeScript', () => {
    for (const p of ['typescript', '@types/react', '@types/node']) {
        assert.ok(gabarit.devDependencies?.[p], `${p} absent des devDependencies du gabarit`);
    }
});

test('le gabarit a une image servie par le projet : l édition sur place la remplace au double-clic (07/12)', () => {
    const page = readFileSync(join(racine, 'template', 'app', 'page.tsx'), 'utf8');
    const src = page.match(/<img[^>]*src="\/([^"]+)"/)?.[1];
    assert.ok(src, 'aucune <img src="/…"> dans le gabarit');
    assert.ok(readFileSync(join(racine, 'template', 'public', src)).length > 0, `public/${src} absent du gabarit`);
});

test("le gabarit charge le préchargement de l'éditeur, servi par le projet lui-même", () => {
    const layout = readFileSync(join(racine, 'template', 'app', 'layout.tsx'), 'utf8');
    assert.match(layout, /<Script[^>]*src="\/onlook-preload-script\.js"[^>]*id="onlook-preload-script"/);
    assert.match(dockerfile, /COPY --from=preload onlook-preload-script\.js \.\/public\/onlook-preload-script\.js/);
    const workflow = readFileSync(join(racine, '..', '..', '.github', 'workflows', 'atelier-image.yml'), 'utf8');
    assert.match(workflow, /build-contexts:\s*\|\s*\n\s*preload=apps\/web\/client\/public/);
});

test("l'image installe les devDependencies du gabarit malgré NODE_ENV=production", () => {
    const bloc = dockerfile.slice(dockerfile.indexOf('WORKDIR /opt/atelier/template'));
    const installation = bloc.slice(0, bloc.indexOf('\n\n'));
    assert.match(installation, /npm (install|ci)\b[^\n]*--include=dev/, "l'installation du gabarit doit porter --include=dev");
});

test('l image installe git : chaque tour de l IA prend un commit (30/11 : git absent, toute écriture MCP en échec)', () => {
    assert.match(dockerfile, /apt-get install[^\n]*\bgit\b/);
});


test('le gabarit porte un .gitignore (node_modules exclu du git add . de l éditeur)', () => {
    const gi = readFileSync(join(racine, 'template', '.gitignore'), 'utf8');
    assert.match(gi, /^node_modules$/m);
    assert.match(gi, /^\.next$/m);
});
