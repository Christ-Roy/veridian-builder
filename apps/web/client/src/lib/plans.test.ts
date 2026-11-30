import { describe, expect, test } from 'bun:test';
import { changementAutorise, depasse, droits, estPlanHub, niveauEffectif, niveauPourPlanHub, limiteAtteinte } from './plans';

describe('plans', () => {
    test('la grille du Hub (free, pro, business, enterprise) et les anciens noms donnent chacun leur niveau', () => {
        expect(niveauPourPlanHub('free')).toBe('freemium');
        expect(niveauPourPlanHub('pro')).toBe('pro');
        expect(niveauPourPlanHub('starter')).toBe('pro');
        expect(niveauPourPlanHub('business')).toBe('business');
        expect(niveauPourPlanHub('enterprise')).toBe('provisionne_max');
        expect(niveauPourPlanHub('internal')).toBe('provisionne_max');
        expect(niveauPourPlanHub('lifetime_partner')).toBe('provisionne_max');
        expect(niveauPourPlanHub('inconnu')).toBe('freemium');
    });

    test('sans organisation (espace personnel) : freemium ; le plan le plus généreux des organisations l emporte', () => {
        expect(niveauEffectif([])).toBe('freemium');
        expect(niveauEffectif(['free', 'pro'])).toBe('pro');
        expect(niveauEffectif(['business', 'pro'])).toBe('business');
        expect(niveauEffectif(['free', 'internal'])).toBe('provisionne_max');
    });

    test('ce que chaque plan donne : atelier, ateliers en même temps, intégrations', () => {
        expect(droits('freemium')).toMatchObject({ atelier: true, ateliersSimultanes: 1, integrations: { github: true, mcp: true } });
        expect(droits('pro').ateliersSimultanes).toBe(2);
        expect(droits('business').ateliersSimultanes).toBe(5);
        expect(droits('provisionne_max').ateliersSimultanes).toBe(-1);
        expect(depasse('freemium', 'ateliersSimultanes', 1)).toBe(true);
        expect(depasse('provisionne_max', 'ateliersSimultanes', 1000)).toBe(false);
    });

    test('business est un plan que le Hub peut poser (grille canonique)', () => {
        expect(estPlanHub('business')).toBe(true);
    });

    test('freemium plafonne à 3 projets ; provisionne_max ne plafonne jamais', () => {
        expect(depasse('freemium', 'projets', 2)).toBe(false);
        expect(depasse('freemium', 'projets', 3)).toBe(true);
        expect(depasse('provisionne_max', 'projets', 100000)).toBe(false);
    });

    test('un plan offert (grant_manual) ne se fait pas rétrograder par la facturation', () => {
        expect(changementAutorise({ planSource: 'grant_manual' }, 'stripe')).toBe(false);
        expect(changementAutorise({ planSource: 'grant_manual' }, 'downgrade_auto')).toBe(false);
        expect(changementAutorise({ planSource: 'grant_manual' }, 'hub')).toBe(true);
        expect(changementAutorise({ planSource: 'stripe' }, 'stripe')).toBe(true);
    });

    test('seuls les noms de plan du contrat sont acceptés', () => {
        expect(estPlanHub('enterprise')).toBe(true);
        expect(estPlanHub('provisionne_max')).toBe(true);
        expect(estPlanHub('banane')).toBe(false);
        expect(estPlanHub(undefined)).toBe(false);
    });

    test('une limite de messages à -1 est illimitée, une limite positive se dépasse', () => {
        expect(limiteAtteinte(0, -1)).toBe(false);
        expect(limiteAtteinte(100000, -1)).toBe(false);
        expect(limiteAtteinte(4, 5)).toBe(false);
        expect(limiteAtteinte(5, 5)).toBe(true);
        expect(limiteAtteinte(0, 0)).toBe(true);
    });
});
