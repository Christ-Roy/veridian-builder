/**
 * Porte de l'atelier : qui peut ouvrir un bac à sable (dispatch du job `builder-projet`) et voir l'aperçu.
 *
 * Ouvert : compte de niveau `provisionne_max` (lib/plans.ts), OU adresse listée dans `ATELIER_COMPTES_AUTORISES`
 * (liste d'adresses séparées par des virgules, Variable Nomad, jamais le dépôt). Tout autre compte reste en
 * « aperçu bientôt disponible », sans aucun dispatch.
 */
import type { NiveauPlan } from '@/lib/plans';

export function listeComptesAtelier(brut: string | undefined): string[] {
    return (brut ?? '')
        .split(',')
        .map((a) => a.trim().toLowerCase())
        .filter((a) => a.length > 0);
}

export function atelierOuvert(niveau: NiveauPlan, email: string | undefined, listeBrute: string | undefined): boolean {
    if (niveau === 'provisionne_max') return true;
    if (!email) return false;
    return listeComptesAtelier(listeBrute).includes(email.trim().toLowerCase());
}
