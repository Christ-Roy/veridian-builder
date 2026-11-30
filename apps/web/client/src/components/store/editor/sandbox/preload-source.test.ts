/**
 * Le script de préchargement injecté dans les sites des clients vient de NOS sources (servi par Builder), jamais d'un CDN
 * tiers ni d'un commit figé de l'amont (30/11 : jsdelivr à d3887f2, API penpal qui ne correspond pas à notre éditeur).
 */
import { describe, expect, test } from 'bun:test';
import { ONLOOK_PRELOAD_SCRIPT_FILE, ONLOOK_PRELOAD_SCRIPT_SRC } from '@onlook/constants';

describe('source du script de préchargement', () => {
    test('la source de production est servie par Builder, pas par un CDN tiers', () => {
        expect(ONLOOK_PRELOAD_SCRIPT_SRC).not.toContain('jsdelivr');
        expect(ONLOOK_PRELOAD_SCRIPT_SRC).not.toContain('onlook-dev');
        expect(ONLOOK_PRELOAD_SCRIPT_SRC).not.toMatch(/^https?:\/\//);
        expect(ONLOOK_PRELOAD_SCRIPT_SRC).toBe(`/${ONLOOK_PRELOAD_SCRIPT_FILE}`);
    });
});
