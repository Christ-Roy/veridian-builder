// Le moteur d'IA n'est jamais choisi par l'app : elle parle au relais du Hub (`/api/ia/v1`),
// qui route vers le moteur de l'utilisateur (sa clé d'API ou son abonnement Claude).
// Source : veridian-hub/docs/MON-IA.md (« Quel modèle répond ») et CONTRAT-HUB.md §5.24.1-5.24.2.

export enum LLMProvider {
    VERIDIAN_HUB = 'veridian-hub',
}

// Alias génériques du Hub. `veridian-auto` laisse le Hub choisir le modèle branché par l'utilisateur.
export enum IA_MODELES {
    AUTO = 'veridian-auto',
    CLAUDE_SONNET = 'claude-sonnet',
    CLAUDE_OPUS = 'claude-opus',
    CLAUDE_HAIKU = 'claude-haiku',
}

export type InitialModelPayload = {
    provider: LLMProvider.VERIDIAN_HUB;
    model: IA_MODELES;
};

export const MODEL_MAX_TOKENS: Record<IA_MODELES, number> = {
    [IA_MODELES.AUTO]: 200000,
    [IA_MODELES.CLAUDE_SONNET]: 200000,
    [IA_MODELES.CLAUDE_OPUS]: 200000,
    [IA_MODELES.CLAUDE_HAIKU]: 200000,
};

// Codes d'erreur que l'app traduit en clair (jamais le texte brut du fournisseur).
export enum IaCodeErreur {
    SANS_MOTEUR = 'ia_sans_moteur',
    IDENTITE_REFUSEE = 'ia_identite_refusee',
    INITIATIVE = 'ia_initiative',
    ACCES = 'ia_acces',
    MODELE_HORS_BRANCHEMENT = 'ia_modele_hors_branchement',
    TROP_DE_DEMANDES = 'ia_trop_de_demandes',
    INDISPONIBLE = 'ia_indisponible',
    IDENTITE_ABSENTE = 'ia_identite_absente',
    ABONNEMENT_HORS_BUILDER = 'ia_abonnement_hors_builder',
    CLE_REFUSEE = 'ia_cle_refusee',
    ETEINTE = 'ia_eteinte',
    INCONNUE = 'ia_inconnue',
}
