import { describe, expect, test } from 'bun:test';
import { IaErreur } from '@onlook/ai';
import { IaCodeErreur } from '@onlook/models';
import { reponseErreurChat } from './reponse';

describe('réponse d’erreur du chat', () => {
    test('compte sans organisation : 403, message en clair et code IA', async () => {
        const r = reponseErreurChat(new IaErreur(IaCodeErreur.IDENTITE_ABSENTE));
        expect(r.status).toBe(403);
        const corps = (await r.json()) as { error: string; iaCode: string };
        expect(corps.iaCode).toBe(IaCodeErreur.IDENTITE_ABSENTE);
        expect(corps.error).toContain('Identité Veridian');
    });

    test('pas de moteur : 409 et code qui ouvre « Connecter Claude »', async () => {
        const r = reponseErreurChat(new IaErreur(IaCodeErreur.SANS_MOTEUR));
        expect(r.status).toBe(409);
        expect(((await r.json()) as { iaCode: string }).iaCode).toBe(IaCodeErreur.SANS_MOTEUR);
    });

    test('erreur ordinaire : 500 avec son message, sans code IA', async () => {
        const r = reponseErreurChat(new Error('base indisponible'));
        expect(r.status).toBe(500);
        const corps = (await r.json()) as { error: string; iaCode?: string };
        expect(corps.error).toBe('base indisponible');
        expect(corps.iaCode).toBeUndefined();
    });
});
