/**
 * Police de l'éditeur sur place (07/12) : la pile calculée garde ses replis. Avant, seul `ui-sans-serif` restait, que
 * Chromium sous Linux ne connaît pas : le titre s'éditait en police à empattements.
 */
import { describe, expect, test } from 'bun:test';

import { premierNomDevant } from '../../src/hooks/use-font-loader';

const PILE = 'ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji"';

describe('pile de polices de l éditeur sur place', () => {
    test('famille générique en tête : la pile entière, rien devant', () => {
        expect(premierNomDevant('ui-sans-serif', PILE)).toBe(PILE);
        expect(premierNomDevant('system-ui', PILE)).toBe(PILE);
    });
    test('police de next/font : son nom nettoyé devant, replis gardés', () => {
        expect(premierNomDevant('Inter', '__Inter_abc123, __Inter_Fallback_abc123')).toBe(
            '"Inter", __Inter_abc123, __Inter_Fallback_abc123',
        );
    });
});
