import { describe, expect, test } from 'bun:test';
import { changementAutorise, depasse, estPlanHub, niveauEffectif, niveauPourPlanHub, limiteAtteinte } from './plans';

describe('plans', () => {
    test('les plans illimités du Hub ouvrent le niveau provisionne_max, le reste reste en freemium', () => {
        expect(niveauPourPlanHub('enterprise')).toBe('provisionne_max');
        expect(niveauPourPlanHub('internal')).toBe('provisionne_max');
        expect(niveauPourPlanHub('lifetime_partner')).toBe('provisionne_max');
        expect(niveauPourPlanHub('pro')).toBe('freemium');
        expect(niveauPourPlanHub('free')).toBe('freemium');
    });

    test('sans organisation (espace personnel) : freemium ; une organisation illimitée l emporte', () => {
        expect(niveauEffectif([])).toBe('freemium');
        expect(niveauEffectif(['free', 'pro'])).toBe('freemium');
        expect(niveauEffectif(['free', 'internal'])).toBe('provisionne_max');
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
