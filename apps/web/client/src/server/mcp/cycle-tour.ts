/**
 * Cycle du tour d'écriture dans le chat. Un tour couvre UNE demande de l'utilisateur, toutes ses étapes : les outils
 * s'exécutent dans le navigateur, et chaque étape revient au serveur avec ses résultats. Le tour s'ouvre sur un nouveau
 * message de l'utilisateur et se ferme à la fin réelle de la réponse, jamais entre deux étapes.
 */
import type { FinishReason } from 'ai';

/** Vrai si la requête porte une nouvelle demande de l'utilisateur (et non la suite d'une réponse avec ses résultats d'outils). */
export function estNouvelleDemande(messages: readonly { role: string }[]): boolean {
    return messages.at(-1)?.role === 'user';
}

/** Vrai si le tour se ferme à la fin de cette requête : tout sauf une étape terminée sur des appels d'outils. */
export function tourSeFerme(raison: FinishReason | 'error'): boolean {
    return raison !== 'tool-calls';
}
