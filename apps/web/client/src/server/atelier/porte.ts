/**
 * Porte de l'atelier : qui peut ouvrir un bac à sable (dispatch du job `builder-projet`) et voir l'aperçu. Le plan du
 * compte en décide seul (lib/plans.ts, plan `builder` posé au Hub par client). La liste d'adresses
 * `ATELIER_COMPTES_AUTORISES` est retirée le 30/11 : Robert choisit au Hub ce qu'il donne, pas dans une Variable Nomad.
 */
import { droits, depasse, type NiveauPlan } from '@/lib/plans';

export function atelierOuvert(niveau: NiveauPlan): boolean {
    return droits(niveau).atelier;
}

/**
 * Message de refus si ouvrir l'atelier `cle` dépasse le nombre d'ateliers allumés en même temps permis par le plan, ou
 * null. Rouvrir un atelier déjà allumé ne compte jamais : `allumes` = ateliers de ce compte en marche.
 */
export function refusAteliersSimultanes(
    niveau: NiveauPlan,
    allumes: readonly string[],
    cle: string,
): string | null {
    if (allumes.includes(cle)) return null;
    if (!depasse(niveau, 'ateliersSimultanes', allumes.length)) return null;
    const max = droits(niveau).ateliersSimultanes;
    return `Votre plan permet ${max} atelier${max > 1 ? 's' : ''} ouvert${max > 1 ? 's' : ''} en même temps : fermez un autre projet (il s'arrête seul après quelques minutes sans activité), ou passez à un plan supérieur.`;
}
