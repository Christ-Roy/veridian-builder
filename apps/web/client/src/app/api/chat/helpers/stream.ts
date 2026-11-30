import { traduireErreurIa } from '@onlook/ai';

export function errorHandler(error: unknown) {
    try {
        console.error('Error in chat', error);
        if (!error) {
            return 'unknown error';
        }

        // Erreurs du relais IA du Hub : message de l'app, jamais le texte du fournisseur.
        const iaErreur = traduireErreurIa(error);
        if (iaErreur) {
            return JSON.stringify({ code: 500, error: iaErreur.message, iaCode: iaErreur.code });
        }

        if (typeof error === 'string') {
            return error;
        }

        if (error instanceof Error) {
            return error.message;
        }
        return JSON.stringify(error);
    } catch (error) {
        console.error('Error in errorHandler', error);
        return 'unknown error';
    }
}
