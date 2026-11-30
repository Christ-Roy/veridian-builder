import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { nomService } from '../src/resolution.mts';

const RACINE = path.resolve(import.meta.dirname, '../../..');
const lire = (rel: string) => readFileSync(path.join(RACINE, rel), 'utf8');
const U = '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c';

test('les noms de services du jobspec des ateliers sont ceux que le relais résout', () => {
    const jobspec = lire('deploy/builder-projet.nomad.hcl');
    const noms = [...jobspec.matchAll(/name\s*=\s*"(builder-projet-\$\{NOMAD_META_projet\}(?:-apercu)?)"/g)].map((m) =>
        m[1].replace('${NOMAD_META_projet}', U),
    );
    assert.deepEqual(noms.sort(), [nomService({ kind: 'apercu', projet: U }), nomService({ kind: 'demon', projet: U })].sort());
});

test('les ports nommés du jobspec sont ceux du démon (8080) et de l aperçu (3000)', () => {
    const jobspec = lire('deploy/builder-projet.nomad.hcl');
    assert.match(jobspec, /port "demon" \{[^}]*to\s*=\s*8080/);
    assert.match(jobspec, /port "apercu" \{[^}]*to\s*=\s*3000/);
});

test('le jobspec des ateliers est dans le namespace builder, avec le réseau et le runtime voulus', () => {
    const jobspec = lire('deploy/builder-projet.nomad.hcl');
    assert.match(jobspec, /job "builder-projet" \{\s*namespace\s*=\s*"builder"/);
    assert.match(jobspec, /mode = "cni\/builder"/);
    assert.match(jobspec, /runtime\s*=\s*"runsc"/);
});

test('le relais est déployé dans l app builder, avec le port et le service que Traefik lit', () => {
    const app = lire('deploy/builder.nomad.hcl');
    assert.match(app, /task "builder-relais"/);
    assert.match(app, /port "relais"/);
    assert.match(app, /name\s*=\s*"builder-relais"/);
    assert.match(app, /HostRegexp\(/);
    assert.match(app, /builder-sans-cookies@file/);
});

test('l image de l app embarque le relais', () => {
    assert.match(lire('Dockerfile'), /apps\/relais\/src/);
});
