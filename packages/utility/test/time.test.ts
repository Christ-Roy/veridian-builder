import { describe, expect, test } from 'bun:test';
import { depuis } from '../src/time';

const T0 = new Date('2026-11-30T03:00:00Z');
const avant = (s: number) => new Date(T0.getTime() - s * 1000);

describe('depuis : date relative dans la langue de l’interface', () => {
    test('minutes, heures, jours et mois ne se confondent plus', () => {
        expect(depuis(avant(36 * 60), 'fr', T0)).toBe('il y a 36 minutes');
        expect(depuis(avant(3 * 3600), 'fr', T0)).toBe('il y a 3 heures');
        expect(depuis(avant(2 * 86400), 'fr', T0)).toBe('avant-hier');
        expect(depuis(avant(70 * 86400), 'fr', T0)).toBe('il y a 2 mois');
    });

    test('à l’instant, et en anglais si l’interface l’est', () => {
        expect(depuis(avant(5), 'fr', T0)).toBe('maintenant');
        expect(depuis(avant(36 * 60), 'en', T0)).toBe('36 minutes ago');
    });
});
