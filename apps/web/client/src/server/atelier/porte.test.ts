import { describe, expect, test } from 'bun:test';
import { atelierOuvert, refusAteliersSimultanes } from './porte';

describe('porte de l atelier, lue dans le plan', () => {
    test('chaque niveau de la grille ouvre l atelier (tout ouvert, dans les limites)', () => {
        expect(atelierOuvert('freemium')).toBe(true);
        expect(atelierOuvert('pro')).toBe(true);
        expect(atelierOuvert('provisionne_max')).toBe(true);
    });

    test('freemium : un seul atelier allumé ; le rouvrir ne compte pas, en ouvrir un second est refusé en clair', () => {
        expect(refusAteliersSimultanes('freemium', [], 'a')).toBeNull();
        expect(refusAteliersSimultanes('freemium', ['a'], 'a')).toBeNull();
        expect(refusAteliersSimultanes('freemium', ['a'], 'b')).toContain('1 atelier ouvert en même temps');
    });

    test('pro : deux ateliers ; provisionne_max : jamais de refus', () => {
        expect(refusAteliersSimultanes('pro', ['a'], 'b')).toBeNull();
        expect(refusAteliersSimultanes('pro', ['a', 'b'], 'c')).toContain('2 ateliers ouverts');
        expect(refusAteliersSimultanes('provisionne_max', ['a', 'b', 'c', 'd', 'e', 'f'], 'g')).toBeNull();
    });
});
