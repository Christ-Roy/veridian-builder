/**
 * Limitation de débit par utilisateur (seau à jetons, en mémoire de l'instance). Borné : au-delà de MAX_CLES entrées, les
 * plus anciennes sont oubliées, jamais une fuite de mémoire contrôlée par un client.
 */
export const MAX_CLES = 5000;

export interface ConfigLimite {
    /** appels autorisés par fenêtre */
    capacite: number;
    /** durée de la fenêtre en ms : la capacité se recharge en continu sur cette durée */
    fenetreMs: number;
}

export class LimiteDebit {
    private readonly seaux = new Map<string, { jetons: number; dernier: number }>();

    constructor(
        private readonly config: ConfigLimite,
        private readonly maintenant: () => number = Date.now,
    ) {}

    /** Consomme un jeton. Rend false si le seau est vide (429 côté appelant). */
    autoriser(cle: string): boolean {
        const t = this.maintenant();
        const seau = this.seaux.get(cle) ?? { jetons: this.config.capacite, dernier: t };
        const recharge = ((t - seau.dernier) * this.config.capacite) / this.config.fenetreMs;
        seau.jetons = Math.min(this.config.capacite, seau.jetons + recharge);
        seau.dernier = t;
        if (!this.seaux.has(cle) && this.seaux.size >= MAX_CLES) {
            const premiere = this.seaux.keys().next().value;
            if (premiere !== undefined) this.seaux.delete(premiere);
        }
        this.seaux.set(cle, seau);
        if (seau.jetons < 1) return false;
        seau.jetons -= 1;
        return true;
    }
}
