import { createHash, createHmac } from 'node:crypto';

/**
 * Jeton court signé pour un appel au démon de l'atelier. Même format que le démon vérifie (apps/atelier, token.ts) :
 * base64url(JSON{p,exp}) "." base64url(HMAC-SHA256(clé, base64url(JSON))). La clé est propre au projet.
 */
export function cleDuProjet(secretMaitre: string, projetId: string): string {
    return createHash('sha256').update(`${secretMaitre}:${projetId}`).digest('hex');
}

export function signerJeton(cle: string, projetId: string, dureeSecondes: number, maintenantMs: number = Date.now()): string {
    const corps = Buffer.from(JSON.stringify({ p: projetId, exp: Math.floor(maintenantMs / 1000) + dureeSecondes }), 'utf8').toString('base64url');
    const mac = createHmac('sha256', cle).update(corps).digest().toString('base64url');
    return `${corps}.${mac}`;
}
