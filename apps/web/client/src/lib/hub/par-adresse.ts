/**
 * `GET /api/users/by-email?hub_user_id=&email=` (CONTRAT-HUB §5.19.7, signé v2) : ce que Builder a retenu d'un compte à sa
 * dernière entrée OIDC. Builder n'a pas d'espace natif distinct : l'espace EST l'organisation du Hub, copiée dans
 * `users.orgs` au callback (`organisationsDuJeton`). La liste est rendue dans l'ordre où Builder l'utilise, jamais retriée
 * ici : `workspaces[0]` est l'espace attribué (nouveaux projets, IA, abonnement : `orgs[0]`), c'est lui que le Hub éprouve.
 *
 * `role` est le rôle natif de Builder : `owner` pour l'organisation dont le compte est propriétaire, `member` sinon (Builder
 * ne donne aucun droit selon le rôle d'organisation ; la copie, elle, garde le rôle absent quand le Hub ne le porte pas).
 */
import type { OrgCopie } from '@onlook/db';

export type CompteCopie = { id: string; email: string; orgs: OrgCopie[] } | null;

export type EspaceParAdresse = { workspace_id: string; hub_tenant_id: string; role: 'owner' | 'member'; nom: string };

export type ReponseParAdresse =
    | { found: false; workspaces: [] }
    | { found: true; hub_user_id: string; email: string; espace: EspaceParAdresse | null; workspaces: EspaceParAdresse[] };

/** `hub_user_id` d'abord ; l'adresse seulement s'il est absent (§5.19.7). Rien de valable : null (400). */
export function critereRecherche(params: URLSearchParams): { hubUserId: string } | { email: string } | null {
    const hubUserId = params.get('hub_user_id')?.trim();
    if (hubUserId) return /^[0-9a-f-]{36}$/i.test(hubUserId) ? { hubUserId: hubUserId.toLowerCase() } : null;
    const email = params.get('email')?.trim().toLowerCase();
    return email && email.includes('@') ? { email } : null;
}

export function reponseParAdresse(compte: CompteCopie): ReponseParAdresse {
    if (!compte) return { found: false, workspaces: [] };
    const workspaces = compte.orgs.map(
        (o): EspaceParAdresse => ({ workspace_id: o.id, hub_tenant_id: o.id, role: o.role === 'owner' ? 'owner' : 'member', nom: o.nom }),
    );
    return { found: true, hub_user_id: compte.id, email: compte.email, espace: workspaces[0] ?? null, workspaces };
}
