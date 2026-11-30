// PostHog retiré : aucune télémétrie de remplacement pour l'instant (décision Robert, lot SaaS).
// Les appelants gardent leur signature ; l'événement est seulement journalisé en développement.
export interface EvenementAnalytique {
    distinctId: string;
    event: string;
    properties?: Record<string, unknown>;
}

export const trackEvent = (evenement: EvenementAnalytique): void => {
    if (process.env.NODE_ENV === 'development') {
        console.debug('[analytics désactivé]', evenement.event);
    }
};
