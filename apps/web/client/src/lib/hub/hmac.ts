/**
 * Signature HMAC v2 des appels Hub vers Builder (CONTRAT-HUB §6.1.1). Fail-closed : secret absent, horodatage hors de
 * ±5 min, signature mal formée, ou signature déjà servie = refus. La v1 (qui ne lie ni méthode ni chemin) n'est pas
 * acceptée : Builder est provisionné en v2 dès le départ.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Base } from '@/lib/auth/session';
import { premierPassage } from './usage-unique';

export const DERIVE_MAX_MS = 5 * 60 * 1000;

/** Signature v2 : `ts\nMÉTHODE\nchemin\nquery\nsha256(corps)`. `chemin` et `query` tels qu'envoyés sur le fil. */
export function signerV2(secret: string, timestamp: string, methode: string, chemin: string, query: string, corps: string): string {
    const empreinte = createHash('sha256').update(corps).digest('hex');
    return createHmac('sha256', secret).update(`${timestamp}\n${methode.toUpperCase()}\n${chemin}\n${query}\n${empreinte}`).digest('hex');
}

const horodatageValable = (timestamp: string, maintenant: number) => {
    const ts = Number(timestamp);
    return /^\d+$/.test(timestamp) && Number.isFinite(ts) && Math.abs(maintenant - ts) <= DERIVE_MAX_MS;
};

export type RefusHub = 'signature_invalide' | 'v1_refusee' | 'signature_deja_servie' | 'indisponible';

/** Vérifie une requête signée v2 (sans effet de bord). Retourne la raison du refus, ou null si la signature est bonne. */
export function verifierSignatureV2(p: {
    secret: string | undefined;
    timestamp: string | null;
    signature: string | null;
    version: string | null;
    methode: string;
    chemin: string;
    query: string;
    corps: string;
    maintenant: number;
}): RefusHub | null {
    if ((p.version ?? '').trim() !== '2') return 'v1_refusee';
    if (!p.secret || !p.timestamp || !p.signature) return 'signature_invalide';
    if (!horodatageValable(p.timestamp, p.maintenant)) return 'signature_invalide';
    if (!/^[0-9a-f]{64}$/i.test(p.signature)) return 'signature_invalide';
    const attendu = Buffer.from(signerV2(p.secret, p.timestamp, p.methode, p.chemin, p.query, p.corps), 'hex');
    const recu = Buffer.from(p.signature, 'hex');
    return timingSafeEqual(attendu, recu) ? null : 'signature_invalide';
}

/**
 * Lit et vérifie une requête du Hub. Une signature valide ne sert qu'une fois : elle est consommée en base (table
 * `signatures_vues`), partagée entre instances et redémarrages.
 */
export async function lireRequeteHub(
    req: Request,
    base: Base,
): Promise<{ ok: true; json: unknown } | { ok: false; raison: RefusHub }> {
    const corps = await req.text();
    const u = new URL(req.url);
    const refus = verifierSignatureV2({
        secret: process.env.HUB_API_SECRET,
        timestamp: req.headers.get('x-veridian-timestamp'),
        signature: req.headers.get('x-veridian-hub-signature'),
        version: req.headers.get('x-veridian-sig-version'),
        methode: req.method,
        chemin: u.pathname,
        query: u.search.replace(/^\?/, ''),
        corps,
        maintenant: Date.now(),
    });
    console.info(JSON.stringify({ evenement: 'hub_signature', a: new Date().toISOString(), methode: req.method, chemin: u.pathname, ...(refus ? { refus } : { version: 2 }) }));
    if (refus) return { ok: false, raison: refus };

    const signature = (req.headers.get('x-veridian-hub-signature') ?? '').toLowerCase();
    try {
        // Gardée 2 × la fenêtre : au-delà, l'horodatage refuse de toute façon.
        if (!(await premierPassage(base, `hub-v2:${signature}`, 2 * DERIVE_MAX_MS))) return { ok: false, raison: 'signature_deja_servie' };
    } catch {
        return { ok: false, raison: 'indisponible' };
    }
    if (!corps) return { ok: true, json: {} };
    try {
        return { ok: true, json: JSON.parse(corps) };
    } catch {
        return { ok: true, json: undefined };
    }
}
