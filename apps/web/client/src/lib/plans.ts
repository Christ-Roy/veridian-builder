/**
 * Plans de Builder : le module unique. Le Hub est la source du plan par organisation ET par app (`hub plan --app builder`,
 * grille canonique free, pro, business, enterprise) ; Builder le stocke (table `hub_tenants`) et le lit ici. Aucune règle
 * de plan ailleurs. Robert choisit au Hub, par client, ce qu'on lui donne (30/11 : « il faut qu'on puisse choisir ce
 * qu'on donne à mes clients ») : chaque niveau ci-dessous dit ce qu'il ouvre. -1 = illimité.
 *
 * - `freemium` : défaut, inscription spontanée. Tout est ouvert, dans des limites (VER-279).
 * - `pro`, `business` : plus d'ateliers ouverts en même temps, de projets et de sites.
 * - `provisionne_max` : tout illimité. Compte provisionné par Robert ou à sa demande (VER-279).
 *
 * L'IA n'est plafonnée nulle part ici : c'est l'IA de l'utilisateur (son fournisseur, sa clé, son abonnement).
 */

export interface DroitsPlan {
    /** bac à sable du projet (aperçu réel, terminal, npm) */
    atelier: boolean;
    /** ateliers allumés en même temps pour ce compte */
    ateliersSimultanes: number;
    projets: number;
    sitesPublies: number;
    integrations: {
        /** import et envoi vers un dépôt GitHub */
        github: boolean;
        /** MCP de l'app : l'IA de l'espace (atelier du Hub) lit et écrit les projets */
        mcp: boolean;
    };
}

const TOUT_OUVERT = { github: true, mcp: true } as const;

export const PLANS = {
    freemium: { atelier: true, ateliersSimultanes: 1, projets: 3, sitesPublies: 1, integrations: TOUT_OUVERT },
    pro: { atelier: true, ateliersSimultanes: 2, projets: 20, sitesPublies: 5, integrations: TOUT_OUVERT },
    business: { atelier: true, ateliersSimultanes: 5, projets: 100, sitesPublies: 25, integrations: TOUT_OUVERT },
    provisionne_max: { atelier: true, ateliersSimultanes: -1, projets: -1, sitesPublies: -1, integrations: TOUT_OUVERT },
} as const satisfies Record<string, DroitsPlan>;

export type NiveauPlan = keyof typeof PLANS;
export type LimiteCle = 'projets' | 'sitesPublies' | 'ateliersSimultanes';
export type Integration = keyof DroitsPlan['integrations'];

export const PLAN_DEFAUT: NiveauPlan = 'freemium';

/** Du moins au plus généreux : le niveau effectif est le plus haut des organisations de l'utilisateur. */
const RANG: readonly NiveauPlan[] = ['freemium', 'pro', 'business', 'provisionne_max'];

/** Plans que le Hub peut poser (CONTRAT-HUB §5.1 et §3.3). Un autre nom est refusé avec la liste. */
export const PLANS_HUB = [
    'free',
    'freemium',
    'starter',
    'pro',
    'business',
    'enterprise',
    'lifetime_site_vitrine',
    'lifetime_partner',
    'internal',
    'provisionne_max',
] as const;

/** Sources du changement de plan (CONTRAT-BILLING §3). `grant_manual` = offert, immunisé contre la facturation. */
export const SOURCES_PLAN = ['hub', 'stripe', 'stripe_trial', 'grant_manual', 'downgrade_auto'] as const;
export type SourcePlan = (typeof SOURCES_PLAN)[number];

/** Nom de plan du Hub (grille canonique et anciens noms) vers le niveau local. Un nom inconnu reste au défaut. */
const NIVEAU_DU_PLAN_HUB: Record<string, NiveauPlan> = {
    free: 'freemium',
    freemium: 'freemium',
    starter: 'pro',
    pro: 'pro',
    lifetime_site_vitrine: 'pro',
    business: 'business',
    enterprise: 'provisionne_max',
    internal: 'provisionne_max',
    lifetime_partner: 'provisionne_max',
    provisionne_max: 'provisionne_max',
};

export const estPlanHub = (p: unknown): p is (typeof PLANS_HUB)[number] =>
    typeof p === 'string' && (PLANS_HUB as readonly string[]).includes(p);

/** Niveau local d'un plan posé par le Hub. */
export function niveauPourPlanHub(plan: string): NiveauPlan {
    return NIVEAU_DU_PLAN_HUB[plan] ?? PLAN_DEFAUT;
}

/** Le plus généreux des plans des organisations ; sans organisation (espace personnel), le défaut. */
export function niveauEffectif(plansDesOrganisations: readonly string[]): NiveauPlan {
    return plansDesOrganisations
        .map(niveauPourPlanHub)
        .reduce<NiveauPlan>((a, b) => (RANG.indexOf(b) > RANG.indexOf(a) ? b : a), PLAN_DEFAUT);
}

export function droits(niveau: NiveauPlan): DroitsPlan {
    return PLANS[niveau];
}

/** Vrai si la limite est atteinte (`actuel` déjà utilisé). Illimité ne dépasse jamais. */
export function depasse(niveau: NiveauPlan, cle: LimiteCle, actuel: number): boolean {
    const max = PLANS[niveau][cle];
    return max !== -1 && actuel >= max;
}

/**
 * Vrai si un compteur a atteint sa limite. Une limite négative (-1) est illimitée : 30/11, `0 >= -1` coupait le chat de
 * tout le monde (« You reached your -1 daily message limit »).
 */
export function limiteAtteinte(utilise: number, limite: number): boolean {
    return limite >= 0 && utilise >= limite;
}

/**
 * Changement venu du Hub. Un plan `grant_manual` ne se fait pas rétrograder par la facturation (CONTRAT-BILLING §3.3-3.4) :
 * refus 409 si la source demandée n'est ni `grant_manual` ni `hub`.
 */
export function changementAutorise(actuel: { planSource: string }, source: SourcePlan): boolean {
    if (actuel.planSource !== 'grant_manual') return true;
    return source === 'grant_manual' || source === 'hub';
}
