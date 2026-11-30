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
    [IaCodeErreur.ABONNEMENT_HORS_BUILDER]:
        "Votre abonnement Claude est bien connecté. L'IA de Builder sur votre abonnement arrive : elle travaillera directement dans votre projet, sans clé ni réglage de votre part.",
    [IaCodeErreur.CLE_REFUSEE]: "Votre clé d'API a été refusée par son fournisseur. Vérifiez-la dans votre espace Veridian.",
    [IaCodeErreur.ETEINTE]:
        "Vous avez éteint l'assistant pour Veridian Builder. Rallumez-le dans votre espace Veridian, rubrique Assistants IA.",
    [IaCodeErreur.INCONNUE]: "L'IA n'a pas pu répondre. Réessayez.",
};

// Codes de corps renvoyés par le relais du Hub (format OpenAI : { error: { message, type, code } }). Le CODE décide, le
// statut n'est qu'un repli : le 30/11, abonnement_hors_builder (400) et modele_hors_branchement (400, attendu en 409)
// retombaient sur « L'IA n'a pas pu répondre » et Robert ne savait pas quoi faire.
// `messageHub` : le message du Hub est écrit pour l'utilisateur, on l'affiche tel quel. Sinon (clé ou fournisseur), le
// message de l'app : jamais le texte d'un fournisseur.
const PAR_CODE: Record<string, { code: IaCodeErreur; messageHub: boolean }> = {
    sans_moteur: { code: IaCodeErreur.SANS_MOTEUR, messageHub: false },
    moteur_absent: { code: IaCodeErreur.SANS_MOTEUR, messageHub: false },
    pas_de_branchement: { code: IaCodeErreur.SANS_MOTEUR, messageHub: true },
    // Message de l'app, jamais celui du Hub : il demandait une clé, alors que l'abonnement sera servi dans l'atelier (Hub, 30/11).
    abonnement_hors_builder: { code: IaCodeErreur.ABONNEMENT_HORS_BUILDER, messageHub: false },
    modele_hors_branchement: { code: IaCodeErreur.MODELE_HORS_BRANCHEMENT, messageHub: true },
    initiative_utilisateur_requise: { code: IaCodeErreur.INITIATIVE, messageHub: true },
    adresse_non_prouvee: { code: IaCodeErreur.ACCES, messageHub: true },
    fournisseur_plafond: { code: IaCodeErreur.TROP_DE_DEMANDES, messageHub: false },
    cle_refusee: { code: IaCodeErreur.CLE_REFUSEE, messageHub: false },
    fournisseur_erreur: { code: IaCodeErreur.INDISPONIBLE, messageHub: false },
    coffre_indisponible: { code: IaCodeErreur.INDISPONIBLE, messageHub: false },
    modeles_indisponibles: { code: IaCodeErreur.INDISPONIBLE, messageHub: false },
    // Retrait volontaire au Hub (iaActivation enabled=false) : allumé d'office, seul l'utilisateur l'éteint. Lien « Rallumer ».
    chat_desactive: { code: IaCodeErreur.ETEINTE, messageHub: false },
    abonnement_ferme: { code: IaCodeErreur.SANS_MOTEUR, messageHub: true },
    plafond_minute: { code: IaCodeErreur.TROP_DE_DEMANDES, messageHub: false },
    plafond_jour: { code: IaCodeErreur.TROP_DE_DEMANDES, messageHub: true },
    espace_etranger: { code: IaCodeErreur.ACCES, messageHub: true },
};

function lireCorps(responseBody: unknown): { code?: string; message?: string } {
    if (typeof responseBody !== 'string') return {};
    try {
        const parse = JSON.parse(responseBody) as { error?: { code?: unknown; message?: unknown } };
        return {
            code: typeof parse.error?.code === 'string' ? parse.error.code : undefined,
            message: typeof parse.error?.message === 'string' ? parse.error.message : undefined,
        };
    } catch {
        return {};
    }
}

const messageLisible = (m: string | undefined): m is string =>
    typeof m === 'string' && m.trim().length > 0 && m.length <= 500;

// Traduit ce qui sort du client IA en IaErreur. Renvoie null si l'erreur n'est pas liée au relais.
export function traduireErreurIa(error: unknown): IaErreur | null {
    if (error instanceof IaErreur) return error;
    if (!APICallError.isInstance(error)) return null;

    const status = error.statusCode;
    const { code, message } = lireCorps(error.responseBody);

    // 401 : clé d'instance ou identité de Builder refusée par le Hub, quel que soit le code.
    if (status === 401) return new IaErreur(IaCodeErreur.IDENTITE_REFUSEE);

    const regle = code ? PAR_CODE[code] : undefined;
    if (regle)
        return new IaErreur(
            regle.code,
            regle.messageHub && messageLisible(message) ? message : undefined,
        );

    if (status === 402) return new IaErreur(IaCodeErreur.SANS_MOTEUR);
    if (status === 403) return new IaErreur(IaCodeErreur.ACCES);
    if (status === 429) return new IaErreur(IaCodeErreur.TROP_DE_DEMANDES);
    if (status === 503 || status === 502 || status === 504) return new IaErreur(IaCodeErreur.INDISPONIBLE);
    // Jamais muet : le code du Hub, s'il existe, accompagne le message générique.
    return new IaErreur(
        IaCodeErreur.INCONNUE,
        code ? `${MESSAGES_IA[IaCodeErreur.INCONNUE]} (code : ${code.slice(0, 60)})` : undefined,
    );
}
