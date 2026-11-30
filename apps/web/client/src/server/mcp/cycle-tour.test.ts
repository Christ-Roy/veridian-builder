import { describe, expect, it } from 'bun:test';

import { estNouvelleDemande, tourSeFerme } from './cycle-tour';

describe('cycle du tour dans le chat (outils exécutés dans le navigateur)', () => {
    it('un message de l utilisateur ouvre un tour ; la suite avec résultats d outils n en ouvre pas', () => {
        expect(estNouvelleDemande([{ role: 'user' }])).toBe(true);
        expect(estNouvelleDemande([{ role: 'user' }, { role: 'assistant' }])).toBe(false);
        expect(estNouvelleDemande([])).toBe(false);
    });

    it('le tour reste ouvert après une étape d appels d outils, se ferme à la fin réelle', () => {
        expect(tourSeFerme('tool-calls')).toBe(false);
        for (const r of [
            'stop',
            'length',
            'content-filter',
            'error',
            'other',
            'unknown',
        ] as const) {
            expect(tourSeFerme(r)).toBe(true);
        }
    });
});
