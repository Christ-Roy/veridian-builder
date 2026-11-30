export interface VerdictPublication {
    autorise: boolean;
    raison?: string;
}

/**
 * Droit de publier pour un utilisateur. STUB : aucun plan n'est encore lu au Hub, donc tout compte connecté peut publier.
 * À remplacer par la lecture du plan (provisionne_max ou freemium) dès que le Hub expose les plans à Builder.
 */
export async function peutPublier(_utilisateurId: string): Promise<VerdictPublication> {
    return { autorise: true };
}
