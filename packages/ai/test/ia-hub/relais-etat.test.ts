import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { IaCodeErreur, IA_MODELES, LLMProvider } from '@onlook/models';
import { streamText } from 'ai';
import { initModel, IaErreur } from '../../src/chat/providers';
import { CLE_TEST, demarrerFauxRelais, SECRET_TEST, type FauxRelais } from './faux-relais';

// Interrupteur IA_RELAIS : « eteint » (défaut) n'appelle jamais le Hub ; « actif » passe par le relais.
let relais: FauxRelais;
const ENV_SAUVEE = { ...process.env };

beforeAll(() => {
    relais = demarrerFauxRelais();
});

afterAll(() => {
    relais.arreter();
});

afterEach(() => {
    for (const cle of ['VERIDIAN_HUB_URL', 'IA_FOURNISSEUR_CLE', 'IA_IDENTITE_SECRET', 'IA_RELAIS']) {
        if (ENV_SAUVEE[cle] === undefined) delete process.env[cle];
        else process.env[cle] = ENV_SAUVEE[cle];
    }
});

const contexte = { hubUserId: 'user-hub-1', workspaceId: 'org-hub-1', fil: 'conv_etat-1' };

function fixerEnvRelais(etat: string | undefined, cle = CLE_TEST) {
    process.env.VERIDIAN_HUB_URL = relais.url;
    process.env.IA_FOURNISSEUR_CLE = cle;
    process.env.IA_IDENTITE_SECRET = SECRET_TEST;
    if (etat === undefined) delete process.env.IA_RELAIS;
    else process.env.IA_RELAIS = etat;
}

describe('interrupteur IA_RELAIS', () => {
    it('éteint (défaut) : refus local, aucune requête au relais', () => {
        fixerEnvRelais(undefined);
        const avant = relais.requetes.length;
        let erreur: unknown;
        try {
            initModel({ provider: LLMProvider.VERIDIAN_HUB, model: IA_MODELES.AUTO, contexte, initiative: 'utilisateur' });
        } catch (e) {
            erreur = e;
        }
        expect(erreur).toBeInstanceOf(IaErreur);
        expect((erreur as IaErreur).code).toBe(IaCodeErreur.SANS_MOTEUR);
        expect(relais.requetes.length).toBe(avant);
    });

    it('éteint explicitement : même refus, même sans clé ni URL', () => {
        process.env.IA_RELAIS = 'eteint';
        expect(() => initModel({ provider: LLMProvider.VERIDIAN_HUB, model: IA_MODELES.AUTO, contexte, initiative: 'utilisateur' }))
            .toThrow(IaErreur);
    });

    it('actif : le relais répond (texte en SSE, en-têtes Bearer et JWT)', async () => {
        fixerEnvRelais('actif');
        const avant = relais.requetes.length;
        const { model } = initModel({ provider: LLMProvider.VERIDIAN_HUB, model: IA_MODELES.AUTO, contexte, initiative: 'utilisateur' });
        expect(await streamText({ model, prompt: 'Salut, MODE:texte' }).text).toBe('Bonjour Robert');
        expect(relais.requetes.length).toBe(avant + 1);
        const requete = relais.requetes.at(-1)!;
        expect(requete.entetes.authorization).toBe(`Bearer ${CLE_TEST}`);
        expect(requete.entetes['x-veridian-ia-identite']).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    });

    it('actif, mauvaise clé fournisseur : le relais refuse en 401', async () => {
        fixerEnvRelais('actif', 'mauvaise-cle');
        const { model } = initModel({ provider: LLMProvider.VERIDIAN_HUB, model: IA_MODELES.AUTO, contexte, initiative: 'utilisateur' });
        const erreurs: unknown[] = [];
        for await (const m of streamText({ model, prompt: 'x, MODE:texte', maxRetries: 0 }).fullStream) {
            if (m.type === 'error') erreurs.push(m.error);
        }
        expect(erreurs.length).toBeGreaterThan(0);
    });
});
