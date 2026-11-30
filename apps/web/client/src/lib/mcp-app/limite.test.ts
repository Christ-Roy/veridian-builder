import { describe, expect, it } from 'bun:test';

import { LimiteDebit, MAX_CLES } from './limite';

describe('limitation de débit par utilisateur', () => {
    it('refuse au-delà de la capacité dans la fenêtre', () => {
        const t = 0;
        const l = new LimiteDebit({ capacite: 3, fenetreMs: 60_000 }, () => t);
        expect([l.autoriser('a'), l.autoriser('a'), l.autoriser('a'), l.autoriser('a')]).toEqual([
            true,
            true,
            true,
            false,
        ]);
    });

    it('un utilisateur ne consomme pas le seau d un autre', () => {
        const l = new LimiteDebit({ capacite: 1, fenetreMs: 60_000 }, () => 0);
        expect(l.autoriser('a')).toBe(true);
        expect(l.autoriser('a')).toBe(false);
        expect(l.autoriser('b')).toBe(true);
    });

    it('se recharge avec le temps', () => {
        let t = 0;
        const l = new LimiteDebit({ capacite: 1, fenetreMs: 1000 }, () => t);
        expect(l.autoriser('a')).toBe(true);
        expect(l.autoriser('a')).toBe(false);
        t = 1000;
        expect(l.autoriser('a')).toBe(true);
    });

    it('reste borné en nombre de clés', () => {
        const l = new LimiteDebit({ capacite: 1, fenetreMs: 60_000 }, () => 0);
        for (let i = 0; i < MAX_CLES + 10; i++) l.autoriser(`k${i}`);
        // la structure interne ne dépasse pas la borne
        expect((l as unknown as { seaux: Map<string, unknown> }).seaux.size).toBeLessThanOrEqual(
            MAX_CLES,
        );
    });
});
