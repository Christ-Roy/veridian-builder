import { createHmac } from 'node:crypto';

/**
 * Jeton court signé pour un appel au démon de l'atelier. Même format que le démon vérifie (apps/atelier, token.ts) :
 * base64url(JSON{p,exp}) "." base64url(HMAC-SHA256(clé, base64url(JSON))). La clé est propre au projet.
 */
/** Clé du démon pour un projet : HMAC-SHA256(ATELIER_SECRET, projet). Dérivation partagée avec le démon. */
export function cleDuProjet(secretMaitre: string, projetId: string): string {
    return createHmac('sha256', secretMaitre).update(projetId).digest('hex');
}

/** Durée de vie maximale d'un jeton du démon : 15 min. Le démon refuse les verbes destructeurs sans `iat`. */
export const DUREE_JETON_MAX_S = 900;

export function signerJeton(cle: string, projetId: string, dureeSecondes: number, maintenantMs: number = Date.now()): string {
    const iat = Math.floor(maintenantMs / 1000);
    const duree = Math.min(Math.max(1, dureeSecondes), DUREE_JETON_MAX_S);
    const charge = { p: projetId, iat, exp: iat + duree };
    const corps = Buffer.from(JSON.stringify(charge), 'utf8').toString('base64url');
    const mac = createHmac('sha256', cle).update(corps).digest().toString('base64url');
    return `${corps}.${mac}`;
}
