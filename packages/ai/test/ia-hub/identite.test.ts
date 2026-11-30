import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'bun:test';
import { signerIdentiteIa } from '../../src/chat/ia-hub/identite';
import { creerVerifieur, RefusIdentite } from './verifieur-relais';

const SECRET = 'secret-de-test-de-trente-deux-octets!';
const AUDIENCE = 'https://hub.test/api/ia/v1';
const MAINTENANT = 1_800_000_000;

const decoder = (jeton: string) => {
    const [entete, corps] = jeton.split('.') as [string, string];
    return {
        entete: JSON.parse(Buffer.from(entete, 'base64url').toString('utf8')),
        charge: JSON.parse(Buffer.from(corps, 'base64url').toString('utf8')),
    };
};

const signer = (extra: Partial<Parameters<typeof signerIdentiteIa>[0]> = {}) =>
    signerIdentiteIa({
        secret: SECRET,
        audience: AUDIENCE,
        workspaceId: 'org-1',
        hubUserId: 'user-1',
        fil: 'fil_abc-123',
        initiative: 'utilisateur',
        maintenant: MAINTENANT,
        ...extra,
    });

describe('signerIdentiteIa', () => {
    it('émet un JWT HS256 aux bons claims, sans champ manquant', () => {
        const { entete, charge } = decoder(signer());
        expect(entete).toEqual({ alg: 'HS256', typ: 'JWT' });
        expect(charge.iss).toBe('veridian-builder');
        expect(charge.aud).toBe(AUDIENCE);
        expect(charge.workspace_id).toBe('org-1');
        expect(charge.hub_user_id).toBe('user-1');
        expect(charge.fil).toBe('fil_abc-123');
        expect(charge.initiative).toBe('utilisateur');
        expect(charge.iat).toBe(MAINTENANT);
        expect(typeof charge.jti).toBe('string');
    });

    it('ne dépasse jamais 60 secondes de vie', () => {
        const { charge } = decoder(signer());
        expect(charge.exp - charge.iat).toBeLessThanOrEqual(60);
        expect(charge.exp - charge.iat).toBe(60);
    });

    it('donne un jti différent à chaque signature', () => {
        const jtis = new Set(Array.from({ length: 50 }, () => decoder(signer()).charge.jti));
        expect(jtis.size).toBe(50);
    });

    it('refuse un secret trop court', () => {
        expect(() => signer({ secret: 'court' })).toThrow('32 octets');
    });

    it('refuse un identifiant de fil hors du motif autorisé', () => {
        expect(() => signer({ fil: 'fil avec espace' })).toThrow('fil');
        expect(() => signer({ fil: '' })).toThrow('fil');
    });

    it('la signature est vérifiable avec le secret seul', () => {
        const jeton = signer();
        const [entete, corps, signature] = jeton.split('.') as [string, string, string];
        const attendue = createHmac('sha256', SECRET).update(`${entete}.${corps}`).digest('base64url');
        expect(signature).toBe(attendue);
    });
});

describe('vérifieur du relais (reproduit les refus du Hub)', () => {
    const verifier = () => creerVerifieur(SECRET, AUDIENCE, () => MAINTENANT);

    it('accepte une assertion neuve et bien formée', () => {
        expect(verifier()(signer()).fil).toBe('fil_abc-123');
    });

    it('refuse une assertion dont la durée dépasse 60 secondes (61 s)', () => {
        const charge = decoder(signer()).charge;
        const trop = { ...charge, exp: charge.iat + 61, jti: 'trop-long' };
        const corps = Buffer.from(JSON.stringify(trop)).toString('base64url');
        const entete = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
        const signature = createHmac('sha256', SECRET).update(`${entete}.${corps}`).digest('base64url');
        expect(() => verifier()(`${entete}.${corps}.${signature}`)).toThrow(RefusIdentite);
    });

    it('refuse une assertion rejouée (même jti)', () => {
        const verifierRelais = verifier();
        const jeton = signer();
        verifierRelais(jeton);
        expect(() => verifierRelais(jeton)).toThrow('jti rejoué');
    });

    it('refuse une mauvaise audience', () => {
        expect(() => verifier()(signer({ audience: 'https://autre.test/api/ia/v1' }))).toThrow('aud');
    });

    it('refuse une signature faite avec un autre secret', () => {
        expect(() => verifier()(signer({ secret: 'autre-secret-de-trente-deux-octets!!' }))).toThrow('signature');
    });

    it('refuse une assertion expirée', () => {
        expect(() => creerVerifieur(SECRET, AUDIENCE, () => MAINTENANT + 61)(signer())).toThrow('expiré');
    });
});
