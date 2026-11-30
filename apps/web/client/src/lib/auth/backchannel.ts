/**
 * Vérification du logout_token de la déconnexion back-channel (OIDC Back-Channel Logout 1.0). Pur : la clé publique est
 * un paramètre, donc testable sans réseau. Le Hub signe en ES256 ; on n'accepte que cet algorithme (pas de `none`, pas
 * de confusion d'algorithme).
 */
import { jwtVerify, type JWTVerifyGetKey } from 'jose';

export const EVENEMENT_LOGOUT = 'http://schemas.openid.net/event/backchannel-logout';

export type CibleLogout = { sub?: string; sid?: string };

export type ParametresLogoutToken = {
    issuer: string;
    audience: string;
    /** Clé publique du Hub (CryptoKey) ou résolveur JWKS. */
    cle: CryptoKey | JWTVerifyGetKey;
};

/** Retourne le `sid` et/ou le `sub` visés. Lève si le jeton est faux, expiré, d'un autre émetteur ou mal formé. */
export async function verifierLogoutToken(jeton: string, p: ParametresLogoutToken): Promise<CibleLogout> {
    const options = { issuer: p.issuer, audience: p.audience, algorithms: ['ES256'] };
    const { payload, protectedHeader } = typeof p.cle === 'function'
        ? await jwtVerify(jeton, p.cle, options)
        : await jwtVerify(jeton, p.cle as CryptoKey, options);
    if (protectedHeader.typ !== undefined && protectedHeader.typ !== 'logout+jwt') throw new Error('typ inattendu');
    const evenements = payload.events as Record<string, unknown> | undefined;
    if (!evenements || typeof evenements !== 'object' || !(EVENEMENT_LOGOUT in evenements)) throw new Error('événement absent');
    // Un logout_token ne porte jamais de nonce : un id_token détourné ne doit pas valoir déconnexion.
    if (payload.nonce !== undefined) throw new Error('nonce interdit dans un logout_token');
    const sid = typeof payload.sid === 'string' ? payload.sid : undefined;
    const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
    if (!sid && !sub) throw new Error('ni sid ni sub');
    return { sid, sub };
}
