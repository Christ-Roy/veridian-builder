/**
 * Lecture de l'hôte d'une requête : seuls `p-<projet>.<domaine>` (aperçu) et `a-<projet>.<domaine>` (démon) passent.
 * `<projet>` a la forme exacte d'un identifiant de projet Builder : un UUID (colonne projects.id, uuid).
 */

/** Un identifiant de projet Builder : UUID, insensible à la casse à l'entrée (l'hôte DNS l'est). */
export const FORME_PROJET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Cible = { kind: 'apercu' | 'demon'; projet: string };

/** La cible d'un hôte, ou null si l'hôte n'est pas un aperçu ou un démon de ce domaine. Sans port, sans point final. */
export function cibleDeHote(hote: string | undefined, domaine: string): Cible | null {
    if (typeof hote !== 'string' || hote.length === 0) return null;
    const nu = hote.toLowerCase().replace(/:\d{1,5}$/, '');
    const suffixe = `.${domaine.toLowerCase()}`;
    if (!nu.endsWith(suffixe)) return null;
    const avant = nu.slice(0, nu.length - suffixe.length);
    const m = /^([pa])-(.+)$/.exec(avant);
    if (!m) return null;
    const projet = m[2];
    if (!FORME_PROJET.test(projet)) return null;
    return { kind: m[1] === 'p' ? 'apercu' : 'demon', projet };
}
