import { describe, expect, it } from 'bun:test';

import { attendOutilsDuNavigateur, estNouvelleDemande } from './cycle-tour';

describe('cycle du tour dans le chat (outils exécutés dans le navigateur)', () => {
    it('un message de l utilisateur ouvre un tour ; la suite avec résultats d outils n en ouvre pas', () => {
        expect(estNouvelleDemande([{ role: 'user' }])).toBe(true);
        expect(estNouvelleDemande([{ role: 'user' }, { role: 'assistant' }])).toBe(false);
        expect(estNouvelleDemande([])).toBe(false);
    });

    it('appel d outil sans résultat dans la réponse : le tour reste ouvert', () => {
        expect(
            attendOutilsDuNavigateur({
                parts: [
                    { type: 'text' },
                    { type: 'tool-read_file', state: 'output-available' },
                    { type: 'tool-search_replace_edit_file', state: 'input-available' },
                ],
            }),
        ).toBe(true);
        expect(
            attendOutilsDuNavigateur({
                parts: [{ type: 'dynamic-tool', state: 'input-available' }],
            }),
        ).toBe(true);
    });

    it('réponse finie (texte, outils tous résolus ou en erreur) : le tour se ferme', () => {
        expect(attendOutilsDuNavigateur({ parts: [{ type: 'text' }] })).toBe(false);
        expect(
            attendOutilsDuNavigateur({
                parts: [
                    { type: 'tool-read_file', state: 'output-available' },
                    { type: 'tool-write_file', state: 'output-error' },
                    { type: 'text' },
                ],
            }),
        ).toBe(false);
        expect(attendOutilsDuNavigateur(undefined)).toBe(false);
    });
});
