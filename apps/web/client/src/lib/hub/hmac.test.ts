import { describe, expect, test } from 'bun:test';
import type { Base } from '@/lib/auth/session';
import { DERIVE_MAX_MS, signerV2, verifierSignatureV2 } from './hmac';
import { premierPassage } from './usage-unique';

const SECRET = 'secret-partage-de-test-0123456789';
const MAINTENANT = 1_800_000_000_000;

function requeteSignee(p: { methode?: string; chemin?: string; query?: string; corps?: string; ts?: number } = {}) {
    const methode = p.methode ?? 'POST';
    const chemin = p.chemin ?? '/api/tenants/update-plan';
    const query = p.query ?? '';
    const corps = p.corps ?? '{"tenant_id":"t1","plan":"enterprise"}';
    const ts = String(p.ts ?? MAINTENANT);
    return {
        secret: SECRET,
        timestamp: ts,
        signature: signerV2(SECRET, ts, methode, chemin, query, corps),
        version: '2',
        methode,
        chemin,
        query,
        corps,
        maintenant: MAINTENANT,
    };
}

describe('signature HMAC v2 du Hub', () => {
    test('accepte une requête signée telle qu envoyée', () => {
        expect(verifierSignatureV2(requeteSignee())).toBeNull();
    });

    test('refuse la signature d une autre route (le chemin est lié)', () => {
        const p = requeteSignee({ chemin: '/api/tenants/provision' });
        expect(verifierSignatureV2({ ...p, chemin: '/api/tenants/update-plan' })).toBe('signature_invalide');
    });

    test('refuse une autre méthode (un GET signé ne vaut pas pour un DELETE)', () => {
        const p = requeteSignee({ methode: 'GET' });
        expect(verifierSignatureV2({ ...p, methode: 'DELETE' })).toBe('signature_invalide');
    });

    test('refuse une query différente', () => {
        const p = requeteSignee({ query: 'a=1' });
        expect(verifierSignatureV2({ ...p, query: 'a=2' })).toBe('signature_invalide');
    });

    test('refuse un corps altéré', () => {
        const p = requeteSignee();
        expect(verifierSignatureV2({ ...p, corps: '{"tenant_id":"t1","plan":"internal"}' })).toBe('signature_invalide');
    });

    test('refuse la v1 (ou sans version)', () => {
        const p = requeteSignee();
        expect(verifierSignatureV2({ ...p, version: null })).toBe('v1_refusee');
        expect(verifierSignatureV2({ ...p, version: '1' })).toBe('v1_refusee');
    });

    test('refuse un horodatage hors de la fenêtre de 5 minutes', () => {
        const p = requeteSignee({ ts: MAINTENANT - DERIVE_MAX_MS - 1000 });
        expect(verifierSignatureV2(p)).toBe('signature_invalide');
    });

    test('refuse sans secret configuré (fail-closed)', () => {
        const p = requeteSignee();
        expect(verifierSignatureV2({ ...p, secret: undefined })).toBe('signature_invalide');
    });
});

/** Base en mémoire qui suit la forme des appels utilisés par premierPassage (delete, insert … onConflictDoNothing). */
function fauxBase() {
    const vues = new Map<string, Date>();
    const base = {
        delete: () => ({ where: async () => undefined }),
        insert: () => ({
            values: (v: { cle: string; expireLe: Date }) => ({
                onConflictDoNothing: () => ({
                    returning: async () => {
                        if (vues.has(v.cle)) return [];
                        vues.set(v.cle, v.expireLe);
                        return [{ cle: v.cle }];
                    },
                }),
            }),
        }),
    };
    return base as unknown as Base;
}

describe('usage unique des signatures v2 (rejeu refusé)', () => {
    test('la première présentation passe, le rejeu est refusé', async () => {
        const base = fauxBase();
        expect(await premierPassage(base, 'hub-v2:abc', DERIVE_MAX_MS * 2, new Date(MAINTENANT))).toBe(true);
        expect(await premierPassage(base, 'hub-v2:abc', DERIVE_MAX_MS * 2, new Date(MAINTENANT + 1000))).toBe(false);
    });

    test('une autre signature passe', async () => {
        const base = fauxBase();
        expect(await premierPassage(base, 'hub-v2:abc', DERIVE_MAX_MS * 2, new Date(MAINTENANT))).toBe(true);
        expect(await premierPassage(base, 'hub-v2:def', DERIVE_MAX_MS * 2, new Date(MAINTENANT))).toBe(true);
    });
});
