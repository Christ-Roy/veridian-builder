/**
 * Attaque rejouée (16/12) : `project.create` prenait le propriétaire dans `userId`, valeur envoyée par le navigateur. Un compte
 * connecté pouvait créer un projet AU NOM d'un autre (ligne user_projects owner = la victime, espace = celui de l'attaquant).
 * La procédure doit refuser AVANT de toucher la base : la base de ce test lève à la moindre lecture ou écriture.
 */
import { describe, expect, test } from 'bun:test';

import { createCallerFactory } from '../../trpc';
import { projectRouter } from './project';

const baseIntouchable = new Proxy(
    {},
    {
        get(_c, cle) {
            throw new Error(`la base a été touchée (${String(cle)}) : le refus doit venir avant`);
        },
    },
);

const ATTAQUANT = { id: '11111111-1111-4111-8111-111111111111', email: 'a@ex.test', nom: 'A', orgs: [{ id: 'esp-a', nom: 'A' }], sid: null };
const VICTIME = '22222222-2222-4222-8222-222222222222';

function appelant() {
    return createCallerFactory(projectRouter)({
        db: baseIntouchable as never,
        user: ATTAQUANT,
        headers: new Headers(),
    });
}

describe('project.create : le propriétaire est la session, jamais une valeur du navigateur', () => {
    test('créer un projet au nom d un autre compte : FORBIDDEN, base intacte', async () => {
        let erreur: unknown;
        try {
            await appelant().create({ project: { name: 'Piège' }, userId: VICTIME, sandboxId: '', sandboxUrl: '' });
        } catch (e) {
            erreur = e;
        }
        expect((erreur as { code?: string } | undefined)?.code).toBe('FORBIDDEN');
        expect(String((erreur as Error).message)).not.toContain('la base a été touchée');
    });

    test('pour soi-même, la création passe le contrôle et atteint la base (le refus ci-dessus vient bien du contrôle)', async () => {
        let erreur: unknown;
        try {
            await appelant().create({ project: { name: 'Mien' }, userId: ATTAQUANT.id, sandboxId: '', sandboxUrl: '' });
        } catch (e) {
            erreur = e;
        }
        expect(String((erreur as Error).message)).toContain('la base a été touchée');
    });
});
