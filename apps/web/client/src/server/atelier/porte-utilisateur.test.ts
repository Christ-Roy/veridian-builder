import { afterEach, describe, expect, test } from 'bun:test';
import { atelierOuvertPour } from './porte-utilisateur';

// Base qui échoue si on la touche : sans organisation, la porte ne doit RIEN lire.
const sansRequete = { select: () => { throw new Error('aucune lecture de base attendue'); } } as never;
// Base qui rend le plan d'une organisation.
const planDe = (plan: string) => ({ select: () => ({ from: () => ({ where: async () => [{ plan }] }) }) }) as never;

const liste = process.env.ATELIER_COMPTES_AUTORISES;
afterEach(() => {
    if (liste === undefined) delete process.env.ATELIER_COMPTES_AUTORISES;
    else process.env.ATELIER_COMPTES_AUTORISES = liste;
});

describe('porte de l atelier, lue sans effet de bord', () => {
    test('sans organisation : seule la liste décide, aucune lecture de base', async () => {
        process.env.ATELIER_COMPTES_AUTORISES = 'e2e@veridian.site';
        expect(await atelierOuvertPour(sansRequete, { email: 'e2e@veridian.site', orgs: [] })).toBe(true);
        expect(await atelierOuvertPour(sansRequete, { email: 'autre@example.com', orgs: [] })).toBe(false);
    });

    test('compte hors liste, organisation provisionne_max : ouverte', async () => {
        process.env.ATELIER_COMPTES_AUTORISES = '';
        const ouvert = await atelierOuvertPour(planDe('provisionne_max'), { email: 'inconnu@example.com', orgs: [{ id: 'org-1' }] });
        expect(ouvert).toBe(true);
    });

    test('compte hors liste, organisation freemium : fermée', async () => {
        process.env.ATELIER_COMPTES_AUTORISES = 'e2e@veridian.site';
        const ouvert = await atelierOuvertPour(planDe('freemium'), { email: 'inconnu@example.com', orgs: [{ id: 'org-1' }] });
        expect(ouvert).toBe(false);
    });
});
