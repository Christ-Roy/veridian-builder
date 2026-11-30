import type { JWK } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { z } from 'zod';

import type { DepsPasserelle } from './passerelle';
import type { Outil } from './protocole';
import { LimiteDebit } from '@/lib/mcp-app/limite';
import { CORPS_MAX_OCTETS } from './limites';
import { traiterAppel } from './passerelle';
import { definitionsOutils } from './protocole';

const ISS = 'https://app.veridian.site';
const AUD = 'https://builder.app.veridian.site/api/mcp';

let privee: CryptoKey;
let cles: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
    const paire = await generateKeyPair('ES256', { extractable: true });
    privee = paire.privateKey;
    const jwk: JWK = {
        ...(await exportJWK(paire.publicKey)),
        kid: 'hub-1',
        alg: 'ES256',
        use: 'sig',
    };
    cles = createLocalJWKSet({ keys: [jwk] });
});

let compteur = 0;
async function jetonHub(
    opts: { sans?: string[]; tenant?: string; duree?: string; jti?: string } = {},
): Promise<string> {
    const charge: Record<string, unknown> = {
        email: 'alice@example.test',
        tenant_id: opts.tenant ?? 'espace-A',
        jti: opts.jti ?? `jti-${++compteur}-${Math.random().toString(36).slice(2)}`,
    };
    for (const c of opts.sans ?? []) delete charge[c];
    return new SignJWT(charge)
        .setProtectedHeader({ alg: 'ES256', kid: 'hub-1' })
        .setIssuer(ISS)
        .setAudience(AUD)
        .setSubject('alice')
        .setIssuedAt()
        .setExpirationTime(opts.duree ?? '60s')
        .sign(privee);
}

const outilFactice: Outil = {
    nom: 'projets_lister',
    description: 'test',
    entree: z.object({}).strict(),
    lecture: true,
    ecriture: false,
    async executer() {
        return { projets: [] };
    },
};

function deps(over: Partial<DepsPasserelle> = {}): DepsPasserelle {
    return {
        issuer: ISS,
        audience: AUD,
        cles,
        limite: new LimiteDebit({ capacite: 1000, fenetreMs: 60_000 }),
        utilisateurConnu: async () => true,
        outils: () => [outilFactice],
        journaliser: () => undefined,
        ...over,
    };
}

const liste = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

async function appel(
    j: string | null,
    texte = liste,
    d = deps(),
    appelHeader: string | null = 'atelier',
) {
    return traiterAppel(
        { authorization: j === null ? null : `Bearer ${j}`, appel: appelHeader, texte },
        d,
    );
}

describe('passerelle MCP : jeton', () => {
    it('sans jeton : 401 jeton_absent', async () => {
        expect((await appel(null)).statut).toBe(401);
    });

    it('jeton altéré : 401', async () => {
        const bon = await jetonHub();
        const [h, c, s] = bon.split('.') as [string, string, string];
        expect((await appel(`${h}.${c}.${s.slice(0, -4)}AAAA`)).statut).toBe(401);
    });

    it('jeton sans espace : tools/list passe (découverte, le Hub ne signe pas tenant_id à ce moment)', async () => {
        const r = await appel(await jetonHub({ sans: ['tenant_id'] }), liste);
        expect(r.statut).toBe(200);
    });

    it('chaque refus de jeton est journalisé avec sa raison, jamais muet', async () => {
        const vus: Array<{ refus?: string }> = [];
        const bon = await jetonHub();
        const [h, c, s] = bon.split('.') as [string, string, string];
        await appel(
            `${h}.${c}.${s.slice(0, -4)}AAAA`,
            liste,
            deps({ journaliser: (i) => vus.push(i) }),
        );
        expect(vus.some((v) => typeof v.refus === 'string')).toBe(true);
    });

    it('jeton de la durée du Hub (300 s) : accepté', async () => {
        expect((await appel(await jetonHub({ duree: '300s' }), liste)).statut).toBe(200);
    });

    it('jeton de plus de 300 s : 401', async () => {
        expect((await appel(await jetonHub({ duree: '6m' }))).statut).toBe(401);
    });

    it('un même jeton sert toute la session MCP du Hub : initialize, tools/list puis tools/list encore', async () => {
        const j = await jetonHub({ jti: 'session-1', duree: '300s' });
        const d = deps();
        const init = JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
                protocolVersion: '2025-06-18',
                capabilities: {},
                clientInfo: { name: 'hub', version: '1' },
            },
        });
        expect((await appel(j, init, d)).statut).toBe(200);
        expect((await appel(j, liste, d)).statut).toBe(200);
        const r = await appel(j, liste, d);
        expect(r.statut).toBe(200);
        expect(r.corps).not.toEqual({ error: 'jeton_rejoue' });
    });

    it('utilisateur inconnu du Builder : 401 hub_user_unknown', async () => {
        const r = await appel(
            await jetonHub(),
            liste,
            deps({ utilisateurConnu: async () => false }),
        );
        expect(r.corps).toEqual({ error: 'hub_user_unknown' });
    });

    it('plan sans l intégration MCP : 403 mcp_hors_plan, journalisé ; plan qui l inclut : passe', async () => {
        const vus: Array<{ refus?: string }> = [];
        const r = await appel(
            await jetonHub(),
            liste,
            deps({ mcpPermis: async () => false, journaliser: (i) => vus.push(i) }),
        );
        expect(r.statut).toBe(403);
        expect(r.corps).toEqual({ error: 'mcp_hors_plan' });
        expect(vus.some((v) => v.refus === 'mcp_hors_plan')).toBe(true);
        expect((await appel(await jetonHub(), liste, deps({ mcpPermis: async () => true }))).statut).toBe(200);
    });
});

describe('passerelle MCP : débit et corps', () => {
    it('au-delà du débit : 429 avec Retry-After', async () => {
        const d = deps({ limite: new LimiteDebit({ capacite: 1, fenetreMs: 60_000 }) });
        await appel(await jetonHub(), liste, d);
        const r = await appel(await jetonHub(), liste, d);
        expect(r.statut).toBe(429);
        expect(r.entetes?.['Retry-After']).toBe('30');
    });

    it('corps trop grand : 413, avant tout traitement', async () => {
        const gros = 'x'.repeat(CORPS_MAX_OCTETS + 1);
        expect((await appel(await jetonHub(), gros)).statut).toBe(413);
    });

    it('JSON invalide : 400 avec code JSON-RPC', async () => {
        const r = await appel(await jetonHub(), '{pas du json');
        expect(r.statut).toBe(400);
    });
});

describe('passerelle MCP : protocole', () => {
    it('tools/list rend les outils avec leurs annotations', async () => {
        const r = await appel(await jetonHub());
        expect(r.statut).toBe(200);
        const outils = (r.corps as { result: { tools: { name: string; annotations: unknown }[] } })
            .result.tools;
        expect(outils.map((o) => o.name)).toEqual(['projets_lister']);
    });

    it('une notification (sans id) rend 202 sans corps', async () => {
        const r = await appel(
            await jetonHub(),
            JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        );
        expect(r.statut).toBe(202);
        expect(r.corps).toBeNull();
    });

    it('la journalisation reçoit l en-tête d appel, sans l utiliser comme autorité', async () => {
        const vus: string[] = [];
        const d = deps({ journaliser: (i) => vus.push(`${i.appel}|${i.sub}`) });
        await appel(await jetonHub(), liste, d, 'atelier');
        expect(vus).toEqual(['atelier|alice']);
    });

    it('en-tête d appel absent : aucune différence d autorisation', async () => {
        expect((await appel(await jetonHub(), liste, deps(), null)).statut).toBe(200);
    });

    it('définitions : noms et annotations relayés', () => {
        const d = definitionsOutils([outilFactice]);
        expect(d[0]).toMatchObject({
            name: 'projets_lister',
            annotations: { readOnlyHint: true, destructiveHint: false },
        });
    });
});
