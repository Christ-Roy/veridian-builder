/**
 * Chiffrement au repos de la clé privée d'une boutique (AES-256-GCM).
 * La clé maîtresse vient de BOUTIQUES_CLE (32 octets en base64) si elle est posée ; sinon elle est dérivée par HKDF
 * du secret maître de l'atelier (ATELIER_SECRET), avec une séparation de domaine : les deux clés ne se déduisent pas
 * l'une de l'autre. Toutes deux vivent en Variable Nomad, jamais dans le dépôt. Changer la source rend illisibles les
 * clés déjà gardées : il faut alors relier les boutiques.
 * Format : `v1.<iv>.<tag>.<chiffré>` en base64url ; la version permet une rotation sans ambiguïté.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';

export class CleMaitreAbsente extends Error {
    readonly nom = 'CleMaitreAbsente';
}

export function cleMaitre(brute: string | undefined): Buffer {
    if (!brute) throw new CleMaitreAbsente('BOUTIQUES_CLE absente : boutiques désactivées');
    const cle = Buffer.from(brute, 'base64');
    if (cle.length !== 32)
        throw new CleMaitreAbsente('BOUTIQUES_CLE doit faire 32 octets en base64');
    return cle;
}

const DOMAINE_HKDF = 'veridian-builder/boutiques/v1';
let avertiRepli = false;

/** Clé maîtresse depuis l'environnement : BOUTIQUES_CLE, sinon dérivée d'ATELIER_SECRET ; lève si aucune. */
interface EnvBoutiques {
    BOUTIQUES_CLE?: string;
    ATELIER_SECRET?: string;
}

export function cleMaitreDepuisEnv(env: EnvBoutiques): Buffer {
    if (env.BOUTIQUES_CLE) return cleMaitre(env.BOUTIQUES_CLE);
    if (!avertiRepli) {
        avertiRepli = true;
        // Repli seulement : une rotation d'ATELIER_SECRET rendrait illisibles les clés de boutique gardées.
        console.warn(
            "[boutiques] BOUTIQUES_CLE absente : clé maîtresse dérivée d'ATELIER_SECRET (repli, à remplacer)",
        );
    }
    const secret = env.ATELIER_SECRET;
    if (!secret || secret.length < 32)
        throw new CleMaitreAbsente('ni BOUTIQUES_CLE ni ATELIER_SECRET : boutiques désactivées');
    return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), DOMAINE_HKDF, 32));
}

/** Source de la clé maîtresse, pour le journal de démarrage (jamais la valeur). */
export function sourceCleMaitre(env: EnvBoutiques): 'BOUTIQUES_CLE' | 'repli ATELIER_SECRET' | 'absente' {
    if (env.BOUTIQUES_CLE) {
        try {
            cleMaitre(env.BOUTIQUES_CLE);
            return 'BOUTIQUES_CLE';
        } catch {
            return 'absente';
        }
    }
    return env.ATELIER_SECRET && env.ATELIER_SECRET.length >= 32 ? 'repli ATELIER_SECRET' : 'absente';
}

export function boutiquesConfigurees(env: EnvBoutiques): boolean {
    try {
        cleMaitreDepuisEnv(env);
        return true;
    } catch {
        return false;
    }
}

export function chiffrer(cle: Buffer, clair: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', cle, iv);
    const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
    const tag = c.getAuthTag();
    return [
        VERSION,
        iv.toString('base64url'),
        tag.toString('base64url'),
        chiffre.toString('base64url'),
    ].join('.');
}

/** Lève si le texte a été altéré, vient d'une autre clé ou n'est pas au format. */
export function dechiffrer(cle: Buffer, scelle: string): string {
    const [version, iv, tag, chiffre] = scelle.split('.');
    if (version !== VERSION || !iv || !tag || chiffre === undefined)
        throw new Error('format de clé chiffrée inconnu');
    const d = createDecipheriv('aes-256-gcm', cle, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(chiffre, 'base64url')), d.final()]).toString('utf8');
}
