import type { JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'bun:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';

import type { ConfigJeton } from './jeton';
import { MAX_JTI, RegistreJti, verifierJetonHub } from './jeton';

const ISS = 'https://app.veridian.site';
const AUD = 'https://builder.app.veridian.site/api/mcp';

let privee: CryptoKey;
let config: ConfigJeton;

beforeAll(async () => {
    const paire = await generateKeyPair('ES256', { extractable: true });
    privee = paire.privateKey;
    const jwk: JWK = {
        ...(await exportJWK(paire.publicKey)),
        kid: 'hub-1',
        alg: 'ES256',
        use: 'sig',
    };
    config = { issuer: ISS, audience: AUD, cles: createLocalJWKSet({ keys: [jwk] }) };
});

let compteur = 0;

/** Jeton conforme au contrat : 60 s par défaut (≤ 300), jti unique, tenant_id présent. Chaque option sort le cas à tester. */
function jeton(
    opts: {
        charge?: Record<string, unknown>;
        aud?: string;
        iss?: string;
        duree?: string;
        kid?: string;
        sans?: string[];
    } = {},
) {
    const charge: Record<string, unknown> = {
        email: 'u@example.test',
        email_verified: true,
        tenant_id: 'espace-1',
        jti: `jti-${++compteur}-${Math.random().toString(36).slice(2)}`,
        ...opts.charge,
    };
    for (const cle of opts.sans ?? []) delete charge[cle];
    let j = new SignJWT(charge)
        .setProtectedHeader({ alg: 'ES256', kid: opts.kid ?? 'hub-1' })
        .setIssuer(opts.iss ?? ISS)
        .setAudience(opts.aud ?? AUD)
        .setIssuedAt()
        .setExpirationTime(opts.duree ?? '60s');
    if (charge.sub === undefined) j = j.setSubject('hub-user-1');
    return j.sign(privee);
}

describe('jeton du Hub (ES256, JWKS, contrat 300 s)', () => {
    it('accepte un jeton conforme et rend sub, espace et jti', async () => {
        const r = await verifierJetonHub(await jeton(), config);
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.sub).toBe('hub-user-1');
            expect(r.tenantId).toBe('espace-1');
            expect(r.email).toBe('u@example.test');
        }
    });

    it('refuse un jeton d une autre audience (app non inscrite)', async () => {
        expect(
            await verifierJetonHub(await jeton({ aud: 'https://autre.example.test/mcp' }), config),
        ).toEqual({ ok: false, raison: 'aud' });
    });

    it('refuse un jeton d un autre émetteur', async () => {
        expect(
            await verifierJetonHub(await jeton({ iss: 'https://faux.example.test' }), config),
        ).toEqual({ ok: false, raison: 'iss' });
    });

    it('refuse un jeton expiré', async () => {
        const maintenant = Math.floor(Date.now() / 1000);
        const expire = await new SignJWT({ tenant_id: 'espace-1', jti: 'expire-1' })
            .setProtectedHeader({ alg: 'ES256', kid: 'hub-1' })
            .setIssuer(ISS)
            .setAudience(AUD)
            .setSubject('hub-user-1')
            .setIssuedAt(maintenant - 3600)
            .setExpirationTime(maintenant - 600)
            .sign(privee);
        expect(await verifierJetonHub(expire, config)).toEqual({ ok: false, raison: 'expire' });
    });

    it('accepte la durée de vie du Hub (300 s, DOWNSTREAM_TTL_S)', async () => {
        expect((await verifierJetonHub(await jeton({ duree: '300s' }), config)).ok).toBe(true);
    });

    it('refuse une durée de vie supérieure à 300 s', async () => {
        expect(await verifierJetonHub(await jeton({ duree: '6m' }), config)).toEqual({
            ok: false,
            raison: 'duree_trop_longue',
        });
    });

    it('refuse un jeton sans jti', async () => {
        expect(await verifierJetonHub(await jeton({ sans: ['jti'] }), config)).toEqual({
            ok: false,
            raison: 'jti_absent',
        });
    });

    it('accepte un jeton sans tenant_id (découverte des outils) : espace absent, jamais un espace par défaut', async () => {
        const r = await verifierJetonHub(await jeton({ sans: ['tenant_id'] }), config);
        expect(r.ok).toBe(true);
        expect(r.ok && r.tenantId).toBeUndefined();
    });

    it('refuse un tenant_id vide ou non texte', async () => {
        expect(await verifierJetonHub(await jeton({ charge: { tenant_id: '' } }), config)).toEqual({
            ok: false,
            raison: 'tenant_invalide',
        });
        expect(await verifierJetonHub(await jeton({ charge: { tenant_id: 42 } }), config)).toEqual({
            ok: false,
            raison: 'tenant_invalide',
        });
    });

    it('refuse une clé inconnue du JWKS', async () => {
        expect(await verifierJetonHub(await jeton({ kid: 'inconnue' }), config)).toEqual({
            ok: false,
            raison: 'cle_inconnue',
        });
    });

    it('refuse un jeton HS256 (algorithme hors ES256)', async () => {
        const { SignJWT: S } = await import('jose');
        const secret = new TextEncoder().encode('secret-de-test-hs256-0123456789abcdef');
        const hs = await new S({ tenant_id: 'espace-1', jti: 'hs-1' })
            .setProtectedHeader({ alg: 'HS256', kid: 'hub-1' })
            .setIssuer(ISS)
            .setAudience(AUD)
            .setSubject('hub-user-1')
            .setIssuedAt()
            .setExpirationTime('60s')
            .sign(secret);
        expect((await verifierJetonHub(hs, config)).ok).toBe(false);
    });

    it('refuse une signature altérée', async () => {
        const bon = await jeton();
        const [h, c, s] = bon.split('.') as [string, string, string];
        const falsifie = `${h}.${c}.${s.slice(0, -4)}AAAA`;
        expect((await verifierJetonHub(falsifie, config)).ok).toBe(false);
    });

    it('refuse un jeton sans sub', async () => {
        const sans = await new SignJWT({ tenant_id: 'espace-1', jti: 'sans-sub' })
            .setProtectedHeader({ alg: 'ES256', kid: 'hub-1' })
            .setIssuer(ISS)
            .setAudience(AUD)
            .setIssuedAt()
            .setExpirationTime('60s')
            .sign(privee);
        expect(await verifierJetonHub(sans, config)).toEqual({ ok: false, raison: 'sub_absent' });
    });

    it('refuse un texte qui n est pas un JWT', async () => {
        expect(await verifierJetonHub('pas-un-jwt', config)).toEqual({
            ok: false,
            raison: 'format',
        });
    });
});

describe('anti-rejeu des jti', () => {
    it('un jti ne passe qu une fois dans la fenêtre', () => {
        const t = 0;
        const r = new RegistreJti(() => t);
        expect(r.premier('a')).toBe(true);
        expect(r.premier('a')).toBe(false);
        expect(r.premier('b')).toBe(true);
    });

    it('oublie un jti après la fenêtre (durée de vie + tolérance)', () => {
        let t = 0;
        const r = new RegistreJti(() => t);
        expect(r.premier('a')).toBe(true);
        t = 100_000;
        expect(r.premier('a')).toBe(false); // encore dans la fenêtre (300 s + 30 s)
        t = 400_000;
        expect(r.premier('a')).toBe(true);
    });

    it('reste borné en mémoire', () => {
        const r = new RegistreJti(() => 0);
        for (let i = 0; i < MAX_JTI + 50; i++) r.premier(`j${i}`);
        expect(r.taille).toBeLessThanOrEqual(MAX_JTI);
    });
});
