import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { IaCodeErreur } from '@onlook/models';
import { generateText, streamText } from 'ai';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fournisseurHub, signerIdentiteIa, traduireErreurIa, type ConfigRelaisHub } from '../../src/chat/providers';
import { CLE_TEST, demarrerFauxRelais, SECRET_TEST, type FauxRelais } from './faux-relais';

// Règle de Robert (30/11) : l'abonnement Claude ne sert « qu'à l'initiative de l'user et jamais en automation ».
// Un tour « utilisateur » naît d'une action de la personne ; tout le reste est « automatique » ; aucun réessai côté app.

const RACINE = join(import.meta.dir, '..', '..', '..', '..');
const DOSSIERS = ['packages', 'apps/web/client/src'].map((d) => join(RACINE, d));

function sources(dossier: string, acc: string[] = []): string[] {
    for (const nom of readdirSync(dossier)) {
        if (nom === 'node_modules' || nom === 'test' || nom === '.next' || nom === 'dist') continue;
        const chemin = join(dossier, nom);
        if (statSync(chemin).isDirectory()) sources(chemin, acc);
        else if (/\.(ts|tsx)$/.test(nom) && !/\.test\.tsx?$/.test(nom)) acc.push(chemin);
    }
    return acc;
}

// Le bloc d'arguments d'un appel : de la parenthèse ouvrante à la fermante qui lui répond.
function blocsDAppel(texte: string, fonction: string): string[] {
    const blocs: string[] = [];
    const re = new RegExp(`\\b${fonction}\\(`, 'g');
    for (let m = re.exec(texte); m; m = re.exec(texte)) {
        if (/function\s+$/.test(texte.slice(Math.max(0, m.index - 20), m.index))) continue; // définition, pas un appel
        let profondeur = 0;
        let i = m.index + m[0].length - 1;
        for (; i < texte.length; i++) {
            if (texte[i] === '(') profondeur++;
            else if (texte[i] === ')' && --profondeur === 0) break;
        }
        blocs.push(texte.slice(m.index, i + 1));
    }
    return blocs;
}

const fichiers = DOSSIERS.flatMap((d) => sources(d)).map((f) => ({ f: relative(RACINE, f), texte: readFileSync(f, 'utf8') }));

describe('abonnement Claude : jamais d’appel sans action de l’utilisateur', () => {
    it('le balayage voit bien les appels connus (sinon il ne prouve rien)', () => {
        const avecInit = fichiers.filter(({ texte }) => blocsDAppel(texte, 'initModel').length > 0).map(({ f }) => f);
        expect(avecInit).toContain('packages/ai/src/agents/root.ts');
        expect(avecInit).toContain('apps/web/client/src/server/api/routers/chat/conversation.ts');
    });

    it('chaque initModel déclare son initiative, et « utilisateur » n’existe qu’au tour du chat', () => {
        const utilisateur: string[] = [];
        for (const { f, texte } of fichiers) {
            for (const bloc of blocsDAppel(texte, 'initModel')) {
                expect({ f, declare: /initiative:\s*'(utilisateur|automatique)'/.test(bloc) }).toEqual({ f, declare: true });
                if (/initiative:\s*'utilisateur'/.test(bloc)) utilisateur.push(f);
            }
        }
        // Seul le tour de chat (route /api/chat, message envoyé par la personne) parle au nom de l'utilisateur.
        // Titre, nom de projet, suggestions, réparation d'outil : automatiques.
        expect(utilisateur).toEqual(['packages/ai/src/agents/root.ts']);
    });

    it('aucun appel au modèle ne se réessaie côté app (maxRetries: 0)', () => {
        const fautifs: string[] = [];
        for (const { f, texte } of fichiers) {
            for (const fn of ['generateText', 'generateObject', 'streamText', 'streamObject']) {
                for (const bloc of blocsDAppel(texte, fn)) {
                    if (!bloc.includes('model')) continue; // import ou type, pas un appel
                    if (!/maxRetries:\s*0\b/.test(bloc)) fautifs.push(`${f} : ${fn}`);
                }
            }
        }
        expect(fautifs).toEqual([]);
    });

    it('l’identité refuse une initiative non déclarée', () => {
        expect(() =>
            signerIdentiteIa({
                secret: SECRET_TEST,
                audience: 'https://hub.invalid/api/ia/v1',
                workspaceId: 'org-1',
                hubUserId: 'user-1',
                fil: 'fil-1',
            } as unknown as Parameters<typeof signerIdentiteIa>[0]),
        ).toThrow('Initiative non déclarée');
    });
});

describe('contre le faux relais en mode abonnement', () => {
    let relais: FauxRelais;
    beforeAll(() => {
        relais = demarrerFauxRelais();
        relais.abonnement = true;
    });
    afterAll(() => relais.arreter());

    const config = (): ConfigRelaisHub => ({ hubUrl: relais.url, cleFournisseur: CLE_TEST, secretIdentite: SECRET_TEST });
    const contexte = { hubUserId: 'user-hub-1', workspaceId: 'org-hub-1', fil: 'conv_init-1' };

    it('un appel automatique est refusé en une seule requête, sans réessai', async () => {
        const avant = relais.requetes.length;
        const modele = fournisseurHub(contexte, config(), 'automatique').chatModel('veridian-auto');
        const erreur = await generateText({ model: modele, prompt: 'Titre ?', maxRetries: 0 }).catch((e: unknown) => e);
        expect(traduireErreurIa(erreur)?.code).toBe(IaCodeErreur.INITIATIVE);
        expect(relais.requetes.length - avant).toBe(1);
    });

    it('un tour de l’utilisateur passe', async () => {
        const modele = fournisseurHub(contexte, config(), 'utilisateur').chatModel('veridian-auto');
        // Le faux relais répond en flux, comme le chat de Builder (streamText).
        const resultat = streamText({ model: modele, prompt: 'Bonjour', maxRetries: 0 });
        expect(await resultat.text).toBe('Bonjour Robert');
    });
});
