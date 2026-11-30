/**
 * Jetons d'accès au démon. Le serveur Builder signe un jeton court, lié à un projet, avec une clé dérivée de ATELIER_SECRET
 * (un secret maître). Le démon reçoit cette clé dérivée au démarrage et vérifie sans jamais connaître le secret maître.
 *
 * Format : base64url(JSON{p,exp}) "." base64url(HMAC-SHA256(clé, base64url(JSON))). Aucune dépendance.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TokenPayload {
    /** identifiant du projet, le démon refuse tout jeton d'un autre projet */
    p: string;
    /** expiration, en secondes depuis l'époque Unix */
    exp: number;
    /** émission, en secondes : exigée pour les verbes destructeurs (un jeton antérieur au démarrage du démon est refusé) */
    iat?: number;
}

const b64 = (buf: Buffer) => buf.toString('base64url');

/**
 * Clé d'un projet : HMAC-SHA256(ATELIER_SECRET, projet), en hexadécimal. Le job reçoit cette clé, jamais le secret maître.
 */
export function deriveProjectKey(masterSecret: string, projectId: string): string {
    return createHmac('sha256', masterSecret).update(projectId).digest('hex');
}

export function signToken(key: string, payload: TokenPayload): string {
    const body = b64(Buffer.from(JSON.stringify(payload), 'utf8'));
    const mac = createHmac('sha256', key).update(body).digest();
    return `${body}.${b64(mac)}`;
}

export type VerifyResult = { ok: true; payload: TokenPayload } | { ok: false; reason: 'format' | 'signature' | 'projet' | 'expire' };

export function verifyToken(
    key: string,
    projectId: string,
    token: string,
    nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifyResult {
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'format' };
    const [body, mac] = parts as [string, string];
    const expected = createHmac('sha256', key).update(body).digest();
    const given = Buffer.from(mac, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'signature' };
    let payload: TokenPayload;
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    } catch {
        return { ok: false, reason: 'format' };
    }
    if (typeof payload.p !== 'string' || typeof payload.exp !== 'number') return { ok: false, reason: 'format' };
    if (payload.p !== projectId) return { ok: false, reason: 'projet' };
    if (payload.exp <= nowSeconds) return { ok: false, reason: 'expire' };
    return { ok: true, payload };
}
