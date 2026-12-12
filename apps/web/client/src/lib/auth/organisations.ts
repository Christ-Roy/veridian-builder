import type { OrgCopie } from '@onlook/db';

/**
 * Lecture de `veridian_orgs` (id_token du Hub, forme { id, nom, role? }). Depuis le 12/12 (Hub ab211c7), la liste porte
 * TOUTES les organisations du compte, propriétaire ou membre, sans ordre garanti ; un simple membre arrive sans `role`
 * tant que ROLE_PORTE de son organisation est fermé.
 *
 * - Un rôle absent reste absent : aucun rôle inventé. Builder ne donne aucun droit selon le rôle d'organisation, le membre
 *   entre donc avec les droits ordinaires.
 * - Une entrée mal formée est ignorée seule (l'ancien parseur rejetait toute la liste, l'utilisateur perdait ses espaces).
 * - `orgs[0]` est l'espace de l'utilisateur (projet, IA, abonnement : contexteIaDe, espace.ts, project.create) : on met en
 *   tête les organisations dont il est propriétaire, l'ordre du Hub étant gardé à l'intérieur de chaque groupe.
 */
export function organisationsDuJeton(brut: unknown): OrgCopie[] {
    if (!Array.isArray(brut)) return [];
    const orgs: OrgCopie[] = [];
    for (const o of brut) {
        if (!o || typeof o !== 'object') continue;
        const { id, nom, role } = o as Record<string, unknown>;
        if (typeof id !== 'string' || !id) continue;
        orgs.push({ id, nom: typeof nom === 'string' ? nom : '', ...(typeof role === 'string' && role ? { role } : {}) });
    }
    return [...orgs.filter((o) => o.role === 'owner'), ...orgs.filter((o) => o.role !== 'owner')];
}
