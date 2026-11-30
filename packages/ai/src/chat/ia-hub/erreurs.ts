import { IaCodeErreur } from '@onlook/models';
import { APICallError } from 'ai';

// Erreur que l'UI sait afficher. Le message est celui de l'app, jamais celui du fournisseur.
export class IaErreur extends Error {
    constructor(
        public readonly code: IaCodeErreur,
        message: string = MESSAGES_IA[code],
    ) {
        super(message);
        this.name = 'IaErreur';
    }
}

export const MESSAGES_IA: Record<IaCodeErreur, string> = {
    [IaCodeErreur.SANS_MOTEUR]: "Votre IA n'est pas encore connectée. Connectez Claude une fois pour discuter ici.",
    [IaCodeErreur.IDENTITE_REFUSEE]: 'Connexion à votre IA refusée. Reconnectez-vous à Veridian puis réessayez.',
    [IaCodeErreur.INITIATIVE]: "Cette action automatique demande une clé d'API.",
    [IaCodeErreur.ACCES]: "Votre IA n'a pas accès à cet espace.",
    [IaCodeErreur.MODELE_HORS_BRANCHEMENT]: "Ce modèle n'est pas disponible avec votre IA branchée.",
    [IaCodeErreur.TROP_DE_DEMANDES]: "Trop de demandes à l'IA. Réessayez dans une minute.",
    [IaCodeErreur.INDISPONIBLE]: "L'IA est momentanément indisponible. Réessayez dans un instant.",
    [IaCodeErreur.IDENTITE_ABSENTE]:
        'Identité Veridian incomplète : votre compte n’a pas d’organisation active. Ouvrez votre espace Veridian, puis reconnectez-vous.',
    [IaCodeErreur.INCONNUE]: "L'IA n'a pas pu répondre. Réessayez.",
};

// Codes de corps renvoyés par le relais du Hub (format OpenAI : { error: { message, type, code } }).
const CODES_SANS_MOTEUR = new Set(['sans_moteur', 'moteur_absent']);

function lireCorps(responseBody: unknown): { code?: string } {
    if (typeof responseBody !== 'string') return {};
    try {
        const parse = JSON.parse(responseBody) as { error?: { code?: unknown } };
        return typeof parse.error?.code === 'string' ? { code: parse.error.code } : {};
    } catch {
        return {};
    }
}

// Traduit ce qui sort du client IA en IaErreur. Renvoie null si l'erreur n'est pas liée au relais.
export function traduireErreurIa(error: unknown): IaErreur | null {
    if (error instanceof IaErreur) return error;
    if (!APICallError.isInstance(error)) return null;

    const status = error.statusCode;
    const { code } = lireCorps(error.responseBody);

    if (status === 402 || (code && CODES_SANS_MOTEUR.has(code))) {
        return new IaErreur(IaCodeErreur.SANS_MOTEUR);
    }
    if (status === 401) return new IaErreur(IaCodeErreur.IDENTITE_REFUSEE);
    if (status === 403) {
        return code === 'initiative_utilisateur_requise'
            ? new IaErreur(IaCodeErreur.INITIATIVE)
            : new IaErreur(IaCodeErreur.ACCES);
    }
    if (status === 409 && code === 'modele_hors_branchement') {
        return new IaErreur(IaCodeErreur.MODELE_HORS_BRANCHEMENT);
    }
    if (status === 429) return new IaErreur(IaCodeErreur.TROP_DE_DEMANDES);
    if (status === 503 || status === 502 || status === 504) return new IaErreur(IaCodeErreur.INDISPONIBLE);
    return new IaErreur(IaCodeErreur.INCONNUE);
}
