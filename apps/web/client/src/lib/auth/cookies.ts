import { env } from '@/env';
import { hkdfSync } from 'node:crypto';
import { DUREE_SESSION_S, DUREE_TRANSACTION_S } from './jetons';

/**
 * Cookies sur l'hôte seul : préfixe `__Host-` (Secure, Path=/, pas de Domain). Jamais Domain=.veridian.site, que le Hub
 * utilise pour son propre cookie.
 */
export const COOKIE_SESSION = '__Host-builder_session';
export const COOKIE_TRANSACTION = '__Host-builder_oidc';

export const optionsCookieSession = (expireLe: Date) => ({
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    expires: expireLe,
    maxAge: DUREE_SESSION_S,
});

export const optionsCookieTransaction = {
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: DUREE_TRANSACTION_S,
};

/** Clés dérivées de SESSION_SECRET (HKDF-SHA256). Deux usages, deux clés : une session n'ouvre jamais une transaction. */
const cache = new Map<string, Uint8Array>();
function derivee(info: string): Uint8Array {
    const hit = cache.get(info);
    if (hit) return hit;
    const cle = new Uint8Array(hkdfSync('sha256', env.SESSION_SECRET, '', info, 32));
    cache.set(info, cle);
    return cle;
}

export const cleSession = () => derivee('builder-session-jws');
export const cleTransaction = () => derivee('builder-oidc-tx-jwe');
