import { IaErreur, type IaContexte } from '@onlook/ai';
import { IaCodeErreur } from '@onlook/models';
import { randomUUID } from 'node:crypto';

// Utilisateur de la session OIDC du Hub : `id` est le `sub` du Hub, `orgs` les organisations lues au dernier jeton.
export interface UtilisateurAvecIdentiteHub {
    id: string;
    orgs: { id: string }[];
}

// L'identité Hub (utilisateur et organisation) vient de la session OIDC, jamais de Supabase.
// Organisation : la première de la session (arbitrage : une organisation active viendra avec le sélecteur).
export function contexteIaDe(utilisateur: UtilisateurAvecIdentiteHub, fil?: string): IaContexte {
    const hubUserId = utilisateur.id;
    const workspaceId = utilisateur.orgs[0]?.id;
    if (!hubUserId || !workspaceId) {
        throw new IaErreur(IaCodeErreur.IDENTITE_ABSENTE);
    }
    // Un fil par conversation ; sans conversation (titre, nom, suggestion) un fil neuf à chaque appel.
    return { hubUserId, workspaceId, fil: fil ?? randomUUID() };
}
