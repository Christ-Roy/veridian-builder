/**
 * Jetons de l'app (cookies), sans dépendance à l'environnement : la clé est un paramètre, donc testable.
 * - Session : JWS HS256 signé qui ne porte que l'id de la session (`ses`). Le reste vit en base (table `sessions`), ce qui
 *   permet la révocation back-channel.
 * - Transaction (entre /api/auth/login et /auth/callback) : JWE chiffré A256GCM, 10 minutes, porte state, nonce, PKCE.
 */
import { EncryptJWT, jwtDecrypt, jwtVerify, SignJWT } from 'jose';

export const DUREE_SESSION_S = 12 * 60 * 60;
export const DUREE_TRANSACTION_S = 10 * 60;

export type TransactionOidc = {
    state: string;
    nonce: string;
    verifier: string;
    retour: string;
    silencieux: boolean;
};

export async function signerJetonSession(cle: Uint8Array, sessionId: string, expireLe: number): Promise<string> {
    return new SignJWT({ ses: sessionId })
        .setProtectedHeader({ alg: 'HS256', typ: 'session+jwt' })
        .setIssuedAt()
        .setExpirationTime(expireLe)
        .sign(cle);
}

/** Retourne l'id de session si la signature et l'échéance sont valides, sinon null. Ne lève jamais. */
export async function lireJetonSession(cle: Uint8Array, jeton: string | undefined): Promise<string | null> {
    if (!jeton) return null;
    try {
        const { payload } = await jwtVerify(jeton, cle, { algorithms: ['HS256'] });
        return typeof payload.ses === 'string' && payload.ses.length > 0 ? payload.ses : null;
    } catch {
        return null;
    }
}

export async function chiffrerTransaction(cle: Uint8Array, tx: TransactionOidc): Promise<string> {
    return new EncryptJWT({ ...tx })
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
        .setIssuedAt()
        .setExpirationTime(`${DUREE_TRANSACTION_S}s`)
        .encrypt(cle);
}

/** Retourne la transaction si elle est intacte et récente, sinon null. Ne lève jamais. */
export async function dechiffrerTransaction(cle: Uint8Array, jeton: string | undefined): Promise<TransactionOidc | null> {
    if (!jeton) return null;
    try {
        const { payload } = await jwtDecrypt(jeton, cle, { contentEncryptionAlgorithms: ['A256GCM'], keyManagementAlgorithms: ['dir'] });
        const { state, nonce, verifier, retour, silencieux } = payload as Record<string, unknown>;
        if (typeof state !== 'string' || typeof nonce !== 'string' || typeof verifier !== 'string') return null;
        if (typeof retour !== 'string' || typeof silencieux !== 'boolean') return null;
        return { state, nonce, verifier, retour, silencieux };
    } catch {
        return null;
    }
}

/** Un retour après connexion ne peut être qu'un chemin relatif de cette app (pas de redirection ouverte). */
export function retourSur(valeur: string | null | undefined): string {
    if (!valeur || !valeur.startsWith('/') || valeur.startsWith('//') || valeur.startsWith('/\\')) return '/projects';
    return valeur;
}
