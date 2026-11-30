import { TRPCError } from '@trpc/server';

// Freestyle retiré (client supprimé) : la publication et la vérification de domaine sont réécrites
// par un autre lot. D'ici là, chaque appel échoue avec un message clair, jamais silencieusement.
export const MESSAGE_HEBERGEMENT_EN_REMPLACEMENT =
    'Publication en cours de remplacement : l\'hébergeur précédent a été retiré.';

export const hebergementEnRemplacement = (): never => {
    throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: MESSAGE_HEBERGEMENT_EN_REMPLACEMENT,
    });
};
