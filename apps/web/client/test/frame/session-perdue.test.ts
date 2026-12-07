/**
 * Session révoquée en cours d'édition (passage donnees-1, 07/12) : retour à la connexion par le Hub puis au projet,
 * jamais l'écran « Erreur au démarrage du projet : UNAUTHORIZED ».
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { estSessionPerdue, urlReconnexion } from '../../src/trpc/session-perdue';

describe('session perdue', () => {
    test('UNAUTHORIZED tRPC reconnu, les autres erreurs non', () => {
        expect(estSessionPerdue({ data: { code: 'UNAUTHORIZED', httpStatus: 401 } })).toBe(true);
        expect(estSessionPerdue({ message: 'UNAUTHORIZED' })).toBe(true);
        expect(estSessionPerdue({ data: { code: 'FORBIDDEN', httpStatus: 403 } })).toBe(false);
        expect(estSessionPerdue(new Error('réseau'))).toBe(false);
        expect(estSessionPerdue(null)).toBe(false);
    });

    test('reconnexion silencieuse qui ramène au projet ouvert', () => {
        expect(urlReconnexion('/project/abc', '?x=1')).toBe(`/api/auth/login?silencieux=1&retour=${encodeURIComponent('/project/abc?x=1')}`);
        // jamais un retour vers un autre site
        expect(urlReconnexion('//evil.test/x')).toBe(`/api/auth/login?silencieux=1&retour=${encodeURIComponent('/projects')}`);
    });

    test('branché sur les requêtes ET les mutations', () => {
        const source = readFileSync(path.resolve(import.meta.dir, '../../src/trpc/query-client.ts'), 'utf8');
        expect(source).toContain('queryCache: new QueryCache({ onError: reconnecterSiSessionPerdue })');
        expect(source).toContain('mutationCache: new MutationCache({ onError: reconnecterSiSessionPerdue })');
    });

    test('l éditeur n affiche pas l écran d erreur pour une session perdue', () => {
        const main = readFileSync(path.resolve(import.meta.dir, '../../src/app/project/[id]/_components/main.tsx'), 'utf8');
        const reconnexion = main.indexOf("error === 'UNAUTHORIZED'");
        const ecranErreur = main.indexOf("t('startError'");
        expect(reconnexion).toBeGreaterThan(-1);
        expect(reconnexion).toBeLessThan(ecranErreur);
    });
});
