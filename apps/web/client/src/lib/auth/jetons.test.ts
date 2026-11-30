import { describe, expect, test } from 'bun:test';
import { chiffrerTransaction, dechiffrerTransaction, lireJetonSession, retourSur, signerJetonSession } from './jetons';

const cle = new Uint8Array(32).fill(7);
const autreCle = new Uint8Array(32).fill(9);
const dans = (s: number) => Math.floor(Date.now() / 1000) + s;

const tx = { state: 's', nonce: 'n', verifier: 'v'.repeat(43), retour: '/projects', silencieux: false };

describe('jeton de session', () => {
    test('relit l identifiant de session signé', async () => {
        const j = await signerJetonSession(cle, 'ses-1', dans(600));
        expect(await lireJetonSession(cle, j)).toBe('ses-1');
    });

    test('refuse un cookie dont le contenu a été altéré', async () => {
        const j = await signerJetonSession(cle, 'ses-1', dans(600));
        const [entete, , signature] = j.split('.');
        const charge = Buffer.from(JSON.stringify({ ses: 'ses-admin', iat: 1, exp: dans(600) })).toString('base64url');
        expect(await lireJetonSession(cle, `${entete}.${charge}.${signature}`)).toBeNull();
    });

    test('refuse un jeton signé avec une autre clé', async () => {
        const j = await signerJetonSession(autreCle, 'ses-1', dans(600));
        expect(await lireJetonSession(cle, j)).toBeNull();
    });

    test('refuse un jeton expiré', async () => {
        const j = await signerJetonSession(cle, 'ses-1', dans(-60));
        expect(await lireJetonSession(cle, j)).toBeNull();
    });

    test('refuse l absence de cookie', async () => {
        expect(await lireJetonSession(cle, undefined)).toBeNull();
    });
});

describe('transaction OIDC chiffrée', () => {
    test('relit la transaction intacte', async () => {
        const j = await chiffrerTransaction(cle, tx);
        expect(await dechiffrerTransaction(cle, j)).toEqual(tx);
    });

    test('refuse une transaction dont le texte chiffré a été modifié', async () => {
        const j = await chiffrerTransaction(cle, tx);
        const morceaux = j.split('.');
        const chiffre = morceaux[3] ?? '';
        const remplace = chiffre[0] === 'A' ? 'B' : 'A';
        morceaux[3] = remplace + chiffre.slice(1);
        expect(await dechiffrerTransaction(cle, morceaux.join('.'))).toBeNull();
    });

    test('refuse une transaction chiffrée avec une autre clé (une session n ouvre pas une transaction)', async () => {
        const j = await chiffrerTransaction(autreCle, tx);
        expect(await dechiffrerTransaction(cle, j)).toBeNull();
    });
});

describe('retour après connexion', () => {
    test('accepte un chemin relatif de l app', () => {
        expect(retourSur('/projects/abc?x=1')).toBe('/projects/abc?x=1');
    });

    test('refuse une redirection ouverte', () => {
        expect(retourSur('https://evil.example')).toBe('/projects');
        expect(retourSur('//evil.example')).toBe('/projects');
        expect(retourSur('/\\evil.example')).toBe('/projects');
        expect(retourSur(null)).toBe('/projects');
    });
});
