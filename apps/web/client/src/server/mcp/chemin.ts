/**
 * Chemins de fichiers d'un projet : relatifs à la racine du projet, jamais hors de celle-ci. Validation côté Builder
 * (avant tout appel au démon, qui refait sa propre vérification). Rend le chemin normalisé ou lève McpErreur.
 */
import { McpErreur } from './protocole';

export const CHEMIN_MAX = 256;
/** Dossiers jamais écrits par l'IA : dépendances et sorties de build (aussi exclus du commit du tour). */
const RESERVES_ECRITURE = new Set(['.git', 'node_modules', '.next']);

export function normaliserChemin(brut: unknown, opts: { ecriture: boolean }): string {
    if (typeof brut !== 'string') throw new McpErreur('chemin_invalide', 400);
    if (brut.length === 0 || brut.length > CHEMIN_MAX) throw new McpErreur('chemin_invalide', 400);
    if (/[\u0000-\u001f\u007f\\]/.test(brut)) throw new McpErreur('chemin_invalide', 400);
    if (brut.startsWith('/')) throw new McpErreur('chemin_invalide', 400);
    const segments = brut.split('/').filter((s) => s !== '' && s !== '.');
    if (segments.length === 0) throw new McpErreur('chemin_invalide', 400);
    if (segments.some((s) => s === '..')) throw new McpErreur('chemin_invalide', 400);
    if (opts.ecriture && RESERVES_ECRITURE.has(segments[0]!))
        throw new McpErreur('chemin_reserve', 403);
    return segments.join('/');
}

/** Dossier de listage : vide = racine du projet. */
export function normaliserDossier(brut: unknown): string {
    if (brut === undefined || brut === '' || brut === '.') return '.';
    return normaliserChemin(brut, { ecriture: false });
}
