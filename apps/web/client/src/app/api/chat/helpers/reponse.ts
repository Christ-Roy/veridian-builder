import { IaErreur } from '@onlook/ai';
import { IaCodeErreur } from '@onlook/models';

/**
 * Réponse JSON d'une erreur du chat, lue par le panneau (message en clair, carte « Connecter Claude » sur `iaCode`).
 * Jamais un 500 nu : le panneau n'afficherait que « Error ».
 * - pas de moteur branché (interrupteur éteint compris) : 409 ;
 * - compte sans identité Hub complète (aucune organisation dans le jeton) : 403 ;
 * - le reste : 500, avec le message.
 */
export function reponseErreurChat(error: unknown): Response {
    let status = 500;
    if (error instanceof IaErreur && error.code === IaCodeErreur.SANS_MOTEUR) status = 409;
    if (error instanceof IaErreur && error.code === IaCodeErreur.IDENTITE_ABSENTE) status = 403;
    return new Response(
        JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
            code: status,
            ...(error instanceof IaErreur && { iaCode: error.code }),
        }),
        { status, headers: { 'Content-Type': 'application/json' } },
    );
}
