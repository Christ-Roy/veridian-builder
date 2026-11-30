import { type CustomDomainVerification, type DrizzleDb } from '@onlook/db';
import { hebergementEnRemplacement } from '../../hebergeur-indisponible';

// Création d'une demande de vérification : elle dépendait du client Freestyle (retiré).
// Échec explicite tant que la vérification de domaine est réécrite.
export const createDomainVerification = async (
    _db: DrizzleDb,
    _domain: string,
    _projectId: string,
    _customDomainId: string,
    _subdomain: string | null,
): Promise<CustomDomainVerification> => {
    return hebergementEnRemplacement();
};
