// Limites de messages IA par plan, lues localement. Plus de facturation (Stripe retiré) :
// le lot identité écrit `plans.ts` (provisionné, freemium) ; cette interface est le point d'entrée commun.
// Tant que plans.ts n'existe pas, tout utilisateur a le freemium : 5 messages par jour, 50 par mois.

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

const FREEMIUM: Plan = {
    nom: 'freemium',
    limites: { messagesParJour: 5, messagesParMois: 50 },
};

export function getPlan(_utilisateur: UtilisateurPlan): Plan {
    return FREEMIUM;
}
