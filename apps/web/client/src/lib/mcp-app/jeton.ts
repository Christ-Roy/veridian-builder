import type { JWTVerifyGetKey } from 'jose';
import { jwtVerify } from 'jose';

/**
 * Vérification du jeton que le Hub présente à l'app (CONTRAT-MCP §Côté app). Builder ne détient AUCUN secret du Hub :
 * il vérifie la signature ES256 avec la clé publique du Hub (JWKS publié, cache borné). `MCP_SIGNING_JWK`, clé privée
 * du Hub, n'est jamais chez nous.
 *
 * Contrôles : alg ES256, `kid` connu du JWKS, `iss` = Hub, `aud` = adresse MCP de Builder telle qu'inscrite au registre,
 * `exp` (tolérance 30 s), `sub` présent. `tenant_id`, s'il est là, est une chaîne (son appartenance est revérifiée
 * par l'appelant, jamais crue sur parole).
 */

export interface ConfigJeton {
    /** iss attendu : https://app.veridian.site */
    issuer: string;
    /** aud attendu : l'adresse MCP de Builder inscrite au registre du Hub */
    audience: string;
    /** clés publiques du Hub (JWKS). En production : createRemoteJWKSet. Injecté par les tests. */
    cles: JWTVerifyGetKey;
}

/** Durée de vie maximale d'un jeton du Hub pour l'app : 300 s (DOWNSTREAM_TTL_S du Hub, contrat MCP commun à toutes les
 * apps ; le « 60 s » du 30/11 était une erreur du contrat, 401 `duree_trop_longue` au premier appel réel). */
export const DUREE_JETON_MAX_S = 300;
const TOLERANCE_HORLOGE_S = 30;

export type ResultatJeton =
    | {
          ok: true;
          sub: string;
          email?: string;
          tenantId?: string;
          jti: string;
          clientName?: string;
          /** « utilisateur » quand l'appel naît d'un geste de la personne (approbation au Hub) */
          initiative?: string;
          /** identifiant de la question de l'utilisateur dans l'atelier du Hub (claim `tour`, alias `approbation`) */
          approbation?: string;
      }
    | {
          ok: false;
          raison:
              | 'format'
              | 'algorithme'
              | 'signature'
              | 'iss'
              | 'aud'
              | 'expire'
              | 'sub_absent'
              | 'tenant_invalide'
              | 'duree_trop_longue'
              | 'jti_absent'
              | 'cle_inconnue';
      };

const identifiantGeste = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : undefined;

export async function verifierJetonHub(token: string, config: ConfigJeton): Promise<ResultatJeton> {
    if (typeof token !== 'string' || token.split('.').length !== 3)
        return { ok: false, raison: 'format' };
    let charge: Record<string, unknown>;
    try {
        const { payload } = await jwtVerify(token, config.cles, {
            algorithms: ['ES256'],
            issuer: config.issuer,
            audience: config.audience,
            clockTolerance: TOLERANCE_HORLOGE_S,
        });
        charge = payload as Record<string, unknown>;
    } catch (e) {
        return { ok: false, raison: raisonJose(e) };
    }
    if (typeof charge.sub !== 'string' || charge.sub.length === 0)
        return { ok: false, raison: 'sub_absent' };
    if (
        typeof charge.iat !== 'number' ||
        typeof charge.exp !== 'number' ||
        charge.exp - charge.iat > DUREE_JETON_MAX_S
    ) {
        return { ok: false, raison: 'duree_trop_longue' };
    }
    if (typeof charge.jti !== 'string' || charge.jti.length === 0)
        return { ok: false, raison: 'jti_absent' };
    // Le Hub ne signe `tenant_id` qu'à l'exécution d'un outil (pas à la découverte, tools/list) : absent, il reste absent,
    // et chaque outil le refuse (`tenant_requis`) ; jamais de repli sur un espace par défaut. Présent, c'est une chaîne.
    if (
        charge.tenant_id !== undefined &&
        (typeof charge.tenant_id !== 'string' || charge.tenant_id.length === 0)
    ) {
        return { ok: false, raison: 'tenant_invalide' };
    }
    return {
        ok: true,
        sub: charge.sub,
        email: typeof charge.email === 'string' ? charge.email : undefined,
        tenantId: charge.tenant_id as string | undefined,
        jti: charge.jti,
        clientName: typeof charge.client_name === 'string' ? charge.client_name : undefined,
        initiative: typeof charge.initiative === 'string' ? charge.initiative : undefined,
        approbation: identifiantGeste(charge.tour) ?? identifiantGeste(charge.approbation),
    };
}

/**
 * Anti-rejeu : un `jti` ne sert qu'une fois, pendant la durée de vie maximale du jeton. Mémoire bornée (MAX_JTI) : au-delà,
 * les plus anciens sont oubliés (fenêtre = durée de vie maximale du jeton plus la tolérance d'horloge).
 */
export const MAX_JTI = 20_000;
export class RegistreJti {
    private readonly vus = new Map<string, number>();
    constructor(
        private readonly maintenant: () => number = Date.now,
        /** fenêtre de mémoire ; par défaut la durée de vie du jeton plus la tolérance d'horloge */
        private readonly fenetreMs: number = (DUREE_JETON_MAX_S + TOLERANCE_HORLOGE_S) * 1000,
    ) {}

    /** true si le jti est neuf (et le retient), false si déjà vu dans la fenêtre. */
    premier(jti: string): boolean {
        const t = this.maintenant();
        // Fenêtre constante : l'ordre d'insertion est l'ordre d'expiration. On s'arrête à la première entrée encore valide
        // (le 30/11, le parcours complet à chaque appel rendait le remplissage quadratique : 6,9 s, pre-push en échec).
        for (const [k, jusque] of this.vus) {
            if (jusque > t) break;
            this.vus.delete(k);
        }
        if (this.vus.has(jti)) return false;
        if (this.vus.size >= MAX_JTI) {
            const plusAncien = this.vus.keys().next().value;
            if (plusAncien !== undefined) this.vus.delete(plusAncien);
        }
        this.vus.set(jti, t + this.fenetreMs);
        return true;
    }

    /** true si l'identifiant est retenu (dans la fenêtre), sans le retenir. */
    contient(jti: string): boolean {
        const jusque = this.vus.get(jti);
        return jusque !== undefined && jusque > this.maintenant();
    }

    get taille(): number {
        return this.vus.size;
    }
}

function raisonJose(e: unknown): Extract<ResultatJeton, { ok: false }>['raison'] {
    const code = (e as { code?: string })?.code ?? '';
    const message = e instanceof Error ? e.message : '';
    if (code === 'ERR_JWKS_NO_MATCHING_KEY') return 'cle_inconnue';
    if (code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
        if (message.includes('"iss"')) return 'iss';
        if (message.includes('"aud"')) return 'aud';
    }
    if (code === 'ERR_JWT_EXPIRED') return 'expire';
    if (code === 'ERR_JOSE_ALG_NOT_ALLOWED') return 'algorithme';
    if (code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED') return 'signature';
    return 'format';
}
