import { createHmac, timingSafeEqual } from 'node:crypto';

// Vérifieur indépendant de la signature Builder, réservé aux tests : il reproduit les refus du relais du Hub
// (signature HS256, émetteur, audience, durée de vie <= 60 s, jti à usage unique).
export interface ChargeVerifiee {
    iss: string;
    aud: string;
    workspace_id: string;
    hub_user_id: string;
    fil: string;
    initiative: string;
    iat: number;
    exp: number;
    jti: string;
}

export class RefusIdentite extends Error {}

export function creerVerifieur(secret: string, audienceAttendue: string, maintenant: () => number = () => Math.floor(Date.now() / 1000)) {
    const jtiVus = new Set<string>();

    return function verifier(jeton: string | null): ChargeVerifiee {
        if (!jeton) throw new RefusIdentite('en-tête absent');
        const morceaux = jeton.split('.');
        if (morceaux.length !== 3) throw new RefusIdentite('format');
        const [entete, corps, signature] = morceaux as [string, string, string];

        const entetePropre = JSON.parse(Buffer.from(entete, 'base64url').toString('utf8')) as { alg?: string };
        if (entetePropre.alg !== 'HS256') throw new RefusIdentite('alg');

        const attendue = createHmac('sha256', secret).update(`${entete}.${corps}`).digest();
        const recue = Buffer.from(signature, 'base64url');
        if (recue.length !== attendue.length || !timingSafeEqual(recue, attendue)) {
            throw new RefusIdentite('signature');
        }

        const charge = JSON.parse(Buffer.from(corps, 'base64url').toString('utf8')) as ChargeVerifiee;
        if (charge.iss !== 'veridian-builder') throw new RefusIdentite('iss');
        if (charge.aud !== audienceAttendue) throw new RefusIdentite('aud');
        if (charge.initiative !== 'utilisateur' && charge.initiative !== 'automatique') throw new RefusIdentite('initiative');
        if (typeof charge.exp !== 'number' || typeof charge.iat !== 'number') throw new RefusIdentite('temps');
        if (charge.exp - charge.iat > 60) throw new RefusIdentite('exp trop lointain');
        if (maintenant() >= charge.exp) throw new RefusIdentite('expiré');
        if (jtiVus.has(charge.jti)) throw new RefusIdentite('jti rejoué');
        jtiVus.add(charge.jti);
        return charge;
    };
}
