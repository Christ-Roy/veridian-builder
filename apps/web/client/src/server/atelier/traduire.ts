import { TRPCError } from '@trpc/server';
import { AtelierIndisponible, AtelierRefuse, ProjetInvalide } from './orchestrateur';

export const BAC_A_SABLE_INDISPONIBLE = 'Bac à sable non configuré : aperçu bientôt disponible';
export const ATELIER_INJOIGNABLE = 'Atelier momentanément injoignable : nouvel essai en cours';

/**
 * Erreurs de l'orchestrateur traduites pour l'éditeur, jamais une erreur brute.
 * PRECONDITION_FAILED est DÉFINITIF côté éditeur (porte fermée, atelier non configuré : « bientôt disponible », plus
 * aucun essai). Une panne passagère de Nomad (délai dépassé, 5xx) est SERVICE_UNAVAILABLE : l'éditeur réessaie.
 * 11/12 : un délai dépassé de Nomad sous charge sortait en PRECONDITION_FAILED ; l'éditeur renonçait pour de bon et
 * l'aperçu restait vide (parcours POC : projet sans atelier pendant 10 min, aucun dispatch).
 */
export function traduireErreurAtelier(e: unknown): never {
    if (e instanceof AtelierIndisponible) {
        throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: ATELIER_INJOIGNABLE, cause: e });
    }
    if (e instanceof AtelierRefuse) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Atelier refusé par la plateforme', cause: e });
    }
    if (e instanceof ProjetInvalide) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: e.message, cause: e });
    }
    throw e;
}
