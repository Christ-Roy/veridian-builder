/**
 * Garde de classe : dans le service des tours, l'atelier ne s'obtient QUE par depsDe (vue par projet, atelier de la
 * branche par défaut). Le 30/11, trois chemins appelaient l'orchestrateur avec l'identifiant du projet : tour vide,
 * fichiers du tour à 0, écriture MCP dans un atelier invisible de l'éditeur.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';

const source = readFileSync(path.join(import.meta.dir, 'service.ts'), 'utf8');

describe('service des tours : atelier par projet seulement', () => {
    it('un seul appel à l orchestrateur, dans depsDe, enveloppé par atelierParProjet', () => {
        const appels = source.match(/orchestrateurDepuisEnv\(\)/g) ?? [];
        expect(appels).toHaveLength(1);
        const depsDe = source.slice(
            source.indexOf('function depsDe'),
            source.indexOf('function depsDe') + 600,
        );
        expect(depsDe).toContain('orchestrateurDepuisEnv()');
        expect(depsDe).toContain('atelierParProjet(');
    });
});
