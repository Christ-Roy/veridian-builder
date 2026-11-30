/**
 * Plans de Builder : le module unique. Le Hub est la source du plan par organisation ; Builder le stocke (table
 * `hub_tenants`) et le lit ici. Aucune règle de plan ailleurs.
 *
 * - `provisionne_max` : tout illimité. Compte provisionné par Robert ou à sa demande (VER-279).
 * - `freemium` : défaut. Tout est ouvert, dans des limites (-1 = illimité). L'IA n'est pas plafonnée ici : c'est l'IA de
 *   l'utilisateur (son fournisseur, sa clé).
 *
 * Les noms de plan du Hub (`enterprise`, `lifetime_partner`, `internal`…) sont ramenés à l'un de ces deux niveaux.
 */

export const PLANS = {
    freemium: { projets: 3, sitesPublies: 1 },
    provisionne_max: { projets: -1, sitesPublies: -1 },
} as const;

export type NiveauPlan = keyof typeof PLANS;
export type LimiteCle = keyof (typeof PLANS)['freemium'];

export const PLAN_DEFAUT: NiveauPlan = 'freemium';

/** Plans que le Hub peut poser (CONTRAT-HUB §5.1 et §3.3). Un autre nom est refusé avec la liste. */
export const PLANS_HUB = [
    'free',
    'freemium',
    'starter',
    'pro',
    'enterprise',
    'lifetime_site_vitrine',
    'lifetime_partner',
    'internal',
    'provisionne_max',
] as const;

/** Sources du changement de plan (CONTRAT-BILLING §3). `grant_manual` = offert, immunisé contre la facturation. */
export const SOURCES_PLAN = ['hub', 'stripe', 'stripe_trial', 'grant_manual', 'downgrade_auto'] as const;
export type SourcePlan = (typeof SOURCES_PLAN)[number];

const ILLIMITES = new Set<string>(['provisionne_max', 'enterprise', 'internal', 'lifetime_partner']);

export const estPlanHub = (p: unknown): p is (typeof PLANS_HUB)[number] =>
    typeof p === 'string' && (PLANS_HUB as readonly string[]).includes(p);

/** Niveau local d'un plan posé par le Hub. */
export function niveauPourPlanHub(plan: string): NiveauPlan {
    return ILLIMITES.has(plan) ? 'provisionne_max' : 'freemium';
}

/** Une organisation qui a un plan illimité ouvre tout ; sinon le défaut. Sans organisation : espace personnel, freemium. */
export function niveauEffectif(plansDesOrganisations: readonly string[]): NiveauPlan {
    return plansDesOrganisations.some((p) => niveauPourPlanHub(p) === 'provisionne_max') ? 'provisionne_max' : PLAN_DEFAUT;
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
