import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { IaCodeErreur } from '@onlook/models';
import { streamText, tool } from 'ai';
import { z } from 'zod';
import { fournisseurHub, traduireErreurIa, type ConfigRelaisHub, type IaContexte } from '../../src/chat/providers';
import { CLE_TEST, demarrerFauxRelais, SECRET_TEST, type FauxRelais } from './faux-relais';

let relais: FauxRelais;

beforeAll(() => {
    relais = demarrerFauxRelais();
});

afterAll(() => {
    relais.arreter();
});

const config = (): ConfigRelaisHub => ({
    hubUrl: relais.url,
    cleFournisseur: CLE_TEST,
    secretIdentite: SECRET_TEST,
});

const contexte = (): IaContexte => ({
    hubUserId: 'user-hub-1',
    workspaceId: 'org-hub-1',
    fil: 'conv_test-1',
});

const modele = () => fournisseurHub(contexte(), config()).chatModel('veridian-auto');

describe('client IA contre le faux relais du Hub', () => {
    it('envoie le texte du relais en flux, avec les en-têtes et le modèle attendus', async () => {
        const resultat = streamText({ model: modele(), prompt: 'Salut, MODE:texte' });
        expect(await resultat.text).toBe('Bonjour Robert');

        const requete = relais.requetes.at(-1);
        expect(requete).toBeDefined();
        expect(requete!.entetes.authorization).toBe(`Bearer ${CLE_TEST}`);
        expect(requete!.corps.model).toBe('veridian-auto');
        expect(requete!.corps.stream).toBe(true);
        expect(requete!.entetes['x-veridian-ia-identite']).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
    });

    it('fait revenir un tool_call au client avec son nom et ses arguments', async () => {
        const resultat = streamText({
            model: modele(),
            prompt: 'Lis le fichier, MODE:outil',
            tools: {
                lire_fichier: tool({
                    description: 'Lit un fichier du projet',
                    inputSchema: z.object({ chemin: z.string() }),
                }),
            },
        });
        const appels = await resultat.toolCalls;
        expect(appels).toHaveLength(1);
        expect(appels[0]?.toolName).toBe('lire_fichier');
        expect(appels[0]?.input).toEqual({ chemin: 'src/app.tsx' });
        expect(await resultat.finishReason).toBe('tool-calls');

        const requete = relais.requetes.at(-1);
        expect(Array.isArray(requete!.corps.tools)).toBe(true);
    });

    it('signe une assertion neuve à chaque appel HTTP (pas de rejeu de jti)', async () => {
        const premier = await streamText({ model: modele(), prompt: 'un, MODE:texte' }).text;
        const second = await streamText({ model: modele(), prompt: 'deux, MODE:texte' }).text;
        expect(premier).toBe('Bonjour Robert');
        expect(second).toBe('Bonjour Robert');
        const jetons = relais.requetes.slice(-2).map((r) => r.entetes['x-veridian-ia-identite']);
        expect(jetons[0]).not.toBe(jetons[1]);
    });

    it('refuse un secret d`identité qui ne correspond pas au relais', async () => {
        const mauvais = fournisseurHub(contexte(), { ...config(), secretIdentite: 'un-autre-secret-trente-deux-octets!!' })
            .chatModel('veridian-auto');
        const erreur = await recupererErreur(streamText({ model: mauvais, prompt: "x, MODE:texte", maxRetries: 0 }));
        expect(traduireErreurIa(erreur)?.code).toBe(IaCodeErreur.IDENTITE_REFUSEE);
    });

    it('refuse une mauvaise clé fournisseur', async () => {
        const mauvaiseCle = fournisseurHub(contexte(), { ...config(), cleFournisseur: 'pas-la-bonne' }).chatModel('veridian-auto');
        const erreur = await recupererErreur(streamText({ model: mauvaiseCle, prompt: "x, MODE:texte", maxRetries: 0 }));
        expect(erreur).toBeDefined();
        expect(traduireErreurIa(erreur)?.code).toBe(IaCodeErreur.IDENTITE_REFUSEE);
    });

    const cas: [string, string, IaCodeErreur][] = [
        ['sans_moteur', 'sans_moteur', IaCodeErreur.SANS_MOTEUR],
        ['initiative', 'initiative', IaCodeErreur.INITIATIVE],
        ['acces', 'acces', IaCodeErreur.ACCES],
        ['hors_branchement', 'hors_branchement', IaCodeErreur.MODELE_HORS_BRANCHEMENT],
        ['limite', 'limite', IaCodeErreur.TROP_DE_DEMANDES],
        ['indisponible', 'indisponible', IaCodeErreur.INDISPONIBLE],
    ];
    for (const [nom, mode, code] of cas) {
        it(`traduit le refus du Hub « ${nom} » en erreur claire, sans texte du fournisseur`, async () => {
            const erreur = await recupererErreur(streamText({ model: modele(), prompt: `x, MODE:${mode}`, maxRetries: 0 }));
            const traduit = traduireErreurIa(erreur);
            expect(traduit?.code).toBe(code);
            expect(traduit?.message).not.toContain('branchée est X');
            expect(traduit?.message).not.toContain(CLE_TEST);
        });
    }
});

// Lit le flux jusqu'à sa fin et renvoie la première erreur (le SDK rejoue un 429 ou un 503 : on le coupe).
async function recupererErreur(resultat: ReturnType<typeof streamText>): Promise<unknown> {
    let premiere: unknown = undefined;
    for await (const morceau of resultat.fullStream) {
        if (morceau.type === 'error' && premiere === undefined) premiere = morceau.error;
    }
    return premiere;
}
