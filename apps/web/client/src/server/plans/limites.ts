// Limites de messages IA. Builder ne les plafonne pas : c'est l'IA de l'utilisateur (son fournisseur, sa clé).
// Le module unique des plans est lib/plans.ts ; -1 = illimité.

export interface LimitesPlan {
    messagesParJour: number;
    messagesParMois: number;
}

export interface Plan {
    nom: string;
    limites: LimitesPlan;
}

export interface UtilisateurPlan {
    id: string;
}

const SANS_PLAFOND: Plan = {
    nom: 'freemium',
    limites: { messagesParJour: -1, messagesParMois: -1 },
};

export function getPlan(_utilisateur: UtilisateurPlan): Plan {
    return SANS_PLAFOND;
}
