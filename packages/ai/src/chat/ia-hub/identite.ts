import { createHmac, randomUUID } from 'node:crypto';

// Assertion d'identité signée par Builder pour le relais IA du Hub (en-tête X-Veridian-Ia-Identite).
// Contrat : veridian-hub/docs/MON-IA.md « Le fournisseur Veridian » (même forme que Twenty).
export const IA_IDENTITE_ISSUER = 'veridian-builder';
export const IA_IDENTITE_DUREE_MAX_S = 60;
const FIL_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export interface IaIdentiteCharge {
    iss: typeof IA_IDENTITE_ISSUER;
    aud: string;
    workspace_id: string;
    hub_user_id: string;
    fil: string;
    initiative: 'utilisateur' | 'automatique';
    iat: number;
    exp: number;
    jti: string;
}

export type Initiative = 'utilisateur' | 'automatique';

export interface SignerIdentiteOptions {
    secret: string;
    audience: string;
    workspaceId: string;
    hubUserId: string;
    fil: string;
    // Obligatoire, sans défaut (Robert, 30/11) : « utilisateur » seulement pour un tour né d'une action de la personne
    // (message envoyé, clic) ; tout le reste (titre, nom, suggestions, réparation) est « automatique », que le Hub
    // refuse en mode abonnement.
    initiative: Initiative;
    maintenant?: number; // secondes epoch, injectable pour les tests
}

const base64url = (entree: Buffer | string): string => Buffer.from(entree).toString('base64url');

export function signerIdentiteIa(options: SignerIdentiteOptions): string {
    if (!options.secret || options.secret.length < 32) {
        throw new Error('IA_IDENTITE_SECRET absent ou trop court (32 octets minimum)');
    }
    if (!FIL_PATTERN.test(options.fil)) {
        throw new Error('Identifiant de fil invalide');
    }
    if (options.initiative !== 'utilisateur' && options.initiative !== 'automatique') {
        throw new Error('Initiative non déclarée');
    }
    if (!options.workspaceId || !options.hubUserId) {
        throw new Error('Identité Hub incomplète');
    }
    const iat = options.maintenant ?? Math.floor(Date.now() / 1000);
    const charge: IaIdentiteCharge = {
        iss: IA_IDENTITE_ISSUER,
        aud: options.audience,
        workspace_id: options.workspaceId,
        hub_user_id: options.hubUserId,
        fil: options.fil,
        initiative: options.initiative,
        iat,
        exp: iat + IA_IDENTITE_DUREE_MAX_S,
        jti: randomUUID(),
    };
    const entete = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const corps = base64url(JSON.stringify(charge));
    const signature = createHmac('sha256', options.secret)
        .update(`${entete}.${corps}`)
        .digest('base64url');
    return `${entete}.${corps}.${signature}`;
}
