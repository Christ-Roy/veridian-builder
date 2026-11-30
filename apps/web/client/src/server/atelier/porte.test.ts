import { describe, expect, test } from 'bun:test';
import { atelierOuvert, listeComptesAtelier } from './porte';

describe('porte de l atelier', () => {
    test('un compte provisionne_max ouvre l atelier, sans liste', () => {
        expect(atelierOuvert('provisionne_max', 'robert@veridian.site', undefined)).toBe(true);
    });

    test('un compte freemium liste ouvre l atelier, casse et espaces ignores', () => {
        const liste = ' Builder-Essai@veridian.site , autre@veridian.site';
        expect(atelierOuvert('freemium', 'builder-essai@VERIDIAN.site', liste)).toBe(true);
        expect(atelierOuvert('freemium', 'autre@veridian.site', liste)).toBe(true);
    });

    test('un compte freemium non liste garde l apercu bientot disponible', () => {
        expect(atelierOuvert('freemium', 'inconnu@example.com', 'builder-essai@veridian.site')).toBe(false);
    });

    test('sans adresse, sans liste ou liste vide : ferme', () => {
        expect(atelierOuvert('freemium', undefined, 'builder-essai@veridian.site')).toBe(false);
        expect(atelierOuvert('freemium', 'builder-essai@veridian.site', undefined)).toBe(false);
        expect(atelierOuvert('freemium', 'builder-essai@veridian.site', ' , ')).toBe(false);
    });

    test('la liste ignore les entrees vides et passe en minuscules', () => {
        expect(listeComptesAtelier('a@x.fr,,  ,B@x.fr')).toEqual(['a@x.fr', 'b@x.fr']);
        expect(listeComptesAtelier(undefined)).toEqual([]);
    });
});
