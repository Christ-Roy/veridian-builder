/**
 * Cycle du tour d'écriture dans le chat. Un tour couvre UNE demande de l'utilisateur, toutes ses étapes : les outils
 * s'exécutent dans le navigateur, et chaque étape revient au serveur avec ses résultats. Le tour s'ouvre sur un nouveau
 * message de l'utilisateur et se ferme à la fin réelle de la réponse, jamais entre deux étapes.
 */

/** Vrai si la requête porte une nouvelle demande de l'utilisateur (et non la suite d'une réponse avec ses résultats d'outils). */
export function estNouvelleDemande(messages: readonly { role: string }[]): boolean {
    return messages.at(-1)?.role === 'user';
}

interface PartieMessage {
    type: string;
    state?: string;
}

/**
 * Vrai si la réponse attend encore l'exécution d'un outil par le navigateur (appel sans résultat) : la réponse continue
 * par une nouvelle requête, le tour reste ouvert. Lu dans le message, jamais dans la raison de fin du modèle : le 30/11
 * (edition-8), le fournisseur ne rendait pas « tool-calls » et le tour se fermait 9 s avant l'écriture de l'IA.
 */
export function attendOutilsDuNavigateur(
    message: { parts?: readonly PartieMessage[] } | undefined,
): boolean {
    return (message?.parts ?? []).some(
        (p) =>
            (p.type.startsWith('tool-') || p.type === 'dynamic-tool') &&
            p.state === 'input-available',
    );
}
