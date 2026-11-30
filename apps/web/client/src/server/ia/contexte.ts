import { IaErreur, type IaContexte } from '@onlook/ai';
import { IaCodeErreur } from '@onlook/models';
import { randomUUID } from 'node:crypto';

// Utilisateur tel que le serveur le connaît : la session porte les identifiants du Hub.
export interface UtilisateurAvecIdentiteHub {
    user_metadata?: Record<string, unknown> | null;
}

// PROVISOIRE, à remplacer par le lot identité : l'identité Hub (utilisateur et organisation)
// vient des revendications OIDC du Hub. Seul ce point lit la session.
export function contexteIaDe(utilisateur: UtilisateurAvecIdentiteHub, fil?: string): IaContexte {
    const hubUserId = utilisateur.user_metadata?.hub_user_id;
    const workspaceId = utilisateur.user_metadata?.hub_organisation_id;
    if (typeof hubUserId !== 'string' || !hubUserId || typeof workspaceId !== 'string' || !workspaceId) {
        throw new IaErreur(IaCodeErreur.IDENTITE_ABSENTE);
    }
    // Un fil par conversation ; sans conversation (titre, nom, suggestion) un fil neuf à chaque appel.
    return { hubUserId, workspaceId, fil: fil ?? randomUUID() };
}
