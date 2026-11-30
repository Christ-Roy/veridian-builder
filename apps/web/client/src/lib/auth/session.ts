/**
 * Session de l'app (après l'OIDC du Hub). Le cookie ne porte qu'un identifiant signé ; l'état vit dans la table `sessions`
 * pour pouvoir révoquer (déconnexion back-channel, compte suspendu).
 */
import { sessions, users, type OrgCopie } from '@onlook/db';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { cleSession, COOKIE_SESSION, optionsCookieSession } from './cookies';
import { DUREE_SESSION_S, lireJetonSession, signerJetonSession } from './jetons';
import type { ClaimsConnexion } from './oidc';

export type Base = typeof import('@onlook/db/src/client').db;

/** Utilisateur de la requête, tel que lu depuis la session. `null` si pas de session valide. */
export type SessionUser = {
    id: string;
    email: string;
    nom: string | null;
    orgs: OrgCopie[];
    sid: string | null;
};

/** Lit la session en base. Une session révoquée, expirée ou sans compte renvoie null. */
export async function lireSessionEnBase(base: Base, sessionId: string, maintenant: Date = new Date()): Promise<SessionUser | null> {
    const lignes = await base
        .select({
            id: users.id,
            email: users.email,
            nom: users.displayName,
            orgs: users.orgs,
            sid: sessions.sid,
        })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt), gt(sessions.expiresAt, maintenant)))
        .limit(1);
    const ligne = lignes[0];
    if (!ligne || !ligne.email) return null;
    return { id: ligne.id, email: ligne.email, nom: ligne.nom, orgs: ligne.orgs, sid: ligne.sid };
}

/** Utilisateur de la requête courante (cookie + base). À utiliser dans les layouts, routes et tRPC. */
export async function sessionCourante(base?: Base): Promise<SessionUser | null> {
    const magasin = await cookies();
    const sessionId = await lireJetonSession(cleSession(), magasin.get(COOKIE_SESSION)?.value);
    if (!sessionId) return null;
    const { db } = await import('@onlook/db/src/client');
    return lireSessionEnBase(base ?? db, sessionId);
}

/** Crée une session pour un compte revenu du Hub et pose le cookie. Retourne l'identifiant créé. */
export async function ouvrirSession(base: Base, claims: ClaimsConnexion, maintenant: Date = new Date()): Promise<string> {
    const id = randomBytes(32).toString('base64url');
    const expireLe = new Date(maintenant.getTime() + DUREE_SESSION_S * 1000);
    await base.insert(sessions).values({ id, userId: claims.sub, sid: claims.sid ?? null, expiresAt: expireLe });
    const jeton = await signerJetonSession(cleSession(), id, Math.floor(expireLe.getTime() / 1000));
    const magasin = await cookies();
    magasin.set(COOKIE_SESSION, jeton, optionsCookieSession(expireLe));
    return id;
}

/** Révoque la session du cookie (déconnexion locale) et efface le cookie. */
export async function fermerSessionCourante(base: Base): Promise<void> {
    const magasin = await cookies();
    const sessionId = await lireJetonSession(cleSession(), magasin.get(COOKIE_SESSION)?.value);
    if (sessionId) {
        await base.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
    }
    magasin.delete(COOKIE_SESSION);
}

/**
 * Révoque pour un logout_token du Hub : le `sid` vise une session ; sans `sid`, toutes les sessions de l'utilisateur (`sub`).
 * Retourne le nombre de sessions révoquées.
 */
export async function revoquerPourLogout(base: Base, cible: { sid?: string; sub?: string }, maintenant: Date = new Date()): Promise<number> {
    if (cible.sid) {
        const lignes = await base
            .update(sessions)
            .set({ revokedAt: maintenant })
            .where(and(eq(sessions.sid, cible.sid), isNull(sessions.revokedAt)))
            .returning({ id: sessions.id });
        return lignes.length;
    }
    if (cible.sub) {
        const lignes = await base
            .update(sessions)
            .set({ revokedAt: maintenant })
            .where(and(eq(sessions.userId, cible.sub), isNull(sessions.revokedAt)))
            .returning({ id: sessions.id });
        return lignes.length;
    }
    return 0;
}
