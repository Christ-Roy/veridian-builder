import { describe, expect, test } from 'bun:test';
import { cheminDeUrl, origineDeUrl } from './url';

describe('adresses d’aperçu sans bac à sable', () => {
    test('une adresse vide ou invalide donne la racine, sans exception', () => {
        expect(cheminDeUrl('')).toBe('/');
        expect(cheminDeUrl(undefined)).toBe('/');
        expect(cheminDeUrl(null)).toBe('/');
        expect(cheminDeUrl('pas une url')).toBe('/');
    });

    test('une adresse valide donne son chemin et son origine', () => {
        expect(cheminDeUrl('https://p-abc.agence-veridian.fr/contact?x=1')).toBe('/contact');
        expect(origineDeUrl('https://p-abc.agence-veridian.fr/contact')).toBe('https://p-abc.agence-veridian.fr');
    });

    test('une origine vide ou invalide vaut null', () => {
        expect(origineDeUrl('')).toBeNull();
        expect(origineDeUrl('pas une url')).toBeNull();
    });
});
