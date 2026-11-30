import { describe, expect, test } from 'bun:test';
import { peutLireFichier } from './fichiers';

/** Appartenance simulée : le projet `p-mien` est à l'utilisateur `u-1` seulement. */
const acces = async (projectId: string, userId: string) => projectId === 'p-mien' && userId === 'u-1';

describe('contrôle d accès aux fichiers de l app', () => {
    test('un aperçu public se lit sans session', async () => {
        const ok = await peutLireFichier({ public: true, projectId: 'p-autre', proprietaireId: null }, null, acces);
        expect(ok).toBe(true);
    });

    test('un fichier privé refuse sans session', async () => {
        const ok = await peutLireFichier({ public: false, projectId: 'p-mien', proprietaireId: null }, null, acces);
        expect(ok).toBe(false);
    });

    test('un membre du projet lit le fichier du projet', async () => {
        const ok = await peutLireFichier({ public: false, projectId: 'p-mien', proprietaireId: null }, { id: 'u-1' }, acces);
        expect(ok).toBe(true);
    });

    test('un utilisateur connecté qui n est pas membre du projet est refusé', async () => {
        const ok = await peutLireFichier({ public: false, projectId: 'p-mien', proprietaireId: null }, { id: 'u-2' }, acces);
        expect(ok).toBe(false);
    });

    test('un fichier sans projet n est lu que par son propriétaire', async () => {
        const f = { public: false, projectId: null, proprietaireId: 'u-1' };
        expect(await peutLireFichier(f, { id: 'u-1' }, acces)).toBe(true);
        expect(await peutLireFichier(f, { id: 'u-2' }, acces)).toBe(false);
    });
});
