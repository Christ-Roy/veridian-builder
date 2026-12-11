import { describe, expect, test } from 'bun:test';
import { TRPCError } from '@trpc/server';
import { AtelierIndisponible, AtelierRefuse, ProjetInvalide } from './orchestrateur';
import { traduireErreurAtelier } from './traduire';

function code(e: unknown): string {
    try {
        traduireErreurAtelier(e);
    } catch (x) {
        return x instanceof TRPCError ? x.code : 'brute';
    }
    return 'aucune';
}

describe('traduireErreurAtelier', () => {
    // 11/12 : un délai dépassé de Nomad sortait en PRECONDITION_FAILED, que l'éditeur traite comme DÉFINITIF (porte
    // fermée) : il renonçait et l'aperçu restait vide. Une panne passagère doit être réessayable.
    test('Nomad injoignable ou lent : SERVICE_UNAVAILABLE (l éditeur réessaie), jamais PRECONDITION_FAILED', () => {
        expect(code(new AtelierIndisponible('Task API : délai dépassé'))).toBe('SERVICE_UNAVAILABLE');
        expect(code(new AtelierIndisponible('Nomad : dispatch a répondu 500'))).toBe('SERVICE_UNAVAILABLE');
    });
    test('refus de la plateforme et projet invalide gardent leur code', () => {
        expect(code(new AtelierRefuse('403'))).toBe('FORBIDDEN');
        expect(code(new ProjetInvalide('x'))).toBe('BAD_REQUEST');
    });
    test('une autre erreur remonte telle quelle', () => {
        expect(code(new Error('autre'))).toBe('brute');
    });
});
