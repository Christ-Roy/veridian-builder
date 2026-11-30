import { describe, expect, test } from 'bun:test';
import { generateKeyPair, SignJWT } from 'jose';
import { EVENEMENT_LOGOUT, verifierLogoutToken } from './backchannel';

const ISS = 'https://app.veridian.site/oidc';
const AUD = 'builder';

async function logoutToken(
    cle: Parameters<SignJWT['sign']>[0],
    charge: Record<string, unknown>,
    opts: { typ?: string; aud?: string; evenement?: boolean; alg?: 'ES256' } = {},
) {
    const events = opts.evenement === false ? {} : { [EVENEMENT_LOGOUT]: {} };
    return new SignJWT({ events, ...charge })
        .setProtectedHeader({ alg: opts.alg ?? 'ES256', typ: opts.typ ?? 'logout+jwt' })
        .setIssuer(ISS)
        .setAudience(opts.aud ?? AUD)
        .setIssuedAt()
        .setJti(crypto.randomUUID())
        .sign(cle);
}

describe('déconnexion back-channel : logout_token', () => {
    test('accepte un logout_token signé par le Hub et vise la session du sid', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, { sid: 'sid-1', sub: 'user-1' });
        const cible = await verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey });
        expect(cible).toEqual({ sid: 'sid-1', sub: 'user-1' });
    });

    test('refuse un logout_token signé par une autre clé (faux jeton)', async () => {
        const hub = await generateKeyPair('ES256');
        const attaquant = await generateKeyPair('ES256');
        const jeton = await logoutToken(attaquant.privateKey, { sid: 'sid-1' });
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: hub.publicKey })).rejects.toThrow();
    });

    test('refuse un logout_token signé en HS256 avec la clé publique (confusion d algorithme)', async () => {
        const { publicKey } = await generateKeyPair('ES256');
        const jeton = await new SignJWT({ events: { [EVENEMENT_LOGOUT]: {} }, sid: 'sid-1' })
            .setProtectedHeader({ alg: 'HS256', typ: 'logout+jwt' })
            .setIssuer(ISS)
            .setAudience(AUD)
            .setIssuedAt()
            .sign(new TextEncoder().encode('secret-public'));
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow();
    });

    test('refuse un autre destinataire (aud)', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, { sid: 'sid-1' }, { aud: 'analytics' });
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow();
    });

    test('refuse un jeton sans l événement back-channel', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, { sid: 'sid-1' }, { evenement: false });
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow();
    });

    test('refuse un jeton qui porte un nonce (un id_token détourné n est pas une déconnexion)', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, { sid: 'sid-1', nonce: 'abc' });
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow('nonce');
    });

    test('refuse un jeton sans sid ni sub', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, {});
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow();
    });

    test('refuse un typ qui n est pas logout+jwt', async () => {
        const { privateKey, publicKey } = await generateKeyPair('ES256');
        const jeton = await logoutToken(privateKey, { sid: 'sid-1' }, { typ: 'JWT' });
        await expect(verifierLogoutToken(jeton, { issuer: ISS, audience: AUD, cle: publicKey })).rejects.toThrow('typ');
    });
});
