/**
 * Pipeline d'un appel MCP venu du Hub : jeton (ES256, ≤ 300 s ; tenant_id exigé par les outils seulement), utilisateur connu,
 * débit, corps borné, puis protocole. Module pur : la route Next ne fait que le brancher, les tests le pilotent.
 */
import type { JWTVerifyGetKey } from 'jose';

import type { Contexte, Outil } from './protocole';
import type { LimiteDebit } from '@/lib/mcp-app/limite';
import { verifierJetonHub } from '@/lib/mcp-app/jeton';
import { CORPS_MAX_OCTETS } from './limites';
import { traiterMessage } from './protocole';

export interface DepsPasserelle {
    issuer: string;
    audience: string;
    cles: JWTVerifyGetKey;
    limite: LimiteDebit;
    utilisateurConnu(sub: string): Promise<boolean>;
    /** le plan du compte permet-il le MCP de l'app (lib/plans.ts, intégration `mcp`) ; absent = permis */
    mcpPermis?(sub: string): Promise<boolean>;
    /** outils de cet appel (construits avec les accès de la requête) */
    outils(contexte: Contexte): Outil[];
    /** journal de l'en-tête X-Veridian-MCP-Appel : information seulement, jamais une autorité */
    journaliser(info: { appel: string | null; sub?: string; outil?: string; refus?: string }): void;
}

export interface ReponsePasserelle {
    statut: number;
    corps: unknown;
    entetes?: Record<string, string>;
}

const refus = (
    statut: number,
    error: string,
    entetes?: Record<string, string>,
): ReponsePasserelle => ({ statut, corps: { error }, entetes });

export async function traiterAppel(
    entrees: { authorization: string | null; appel: string | null; texte: string },
    deps: DepsPasserelle,
): Promise<ReponsePasserelle> {
    const entete = entrees.authorization ?? '';
    if (!entete.startsWith('Bearer ')) return refus(401, 'jeton_absent');

    const jeton = await verifierJetonHub(entete.slice(7), {
        issuer: deps.issuer,
        audience: deps.audience,
        cles: deps.cles,
    });
    // Chaque refus est journalisé avec sa raison (jamais le jeton) : le 30/11, un 401 muet a coûté un aller-retour au Hub.
    if (!jeton.ok) {
        deps.journaliser({ appel: entrees.appel, refus: jeton.raison });
        if (jeton.raison === 'tenant_invalide') return refus(403, 'tenant_requis');
        return refus(401, 'jeton_refuse', {});
    }

    // Pas d'anti-rejeu du jti : le Hub ouvre une session MCP avec UN jeton et le réutilise pour initialize, tools/list
    // et chaque tools/call pendant sa durée de vie (≤ 300 s, contrat commun aux apps). Le 30/11, le refus du second
    // appel (`jeton_rejoue`) cassait toute session. Le jeton reste un bearer borné : signature, kid, iss, aud, exp, durée.
    deps.journaliser({ appel: entrees.appel, sub: jeton.sub });

    if (!(await deps.utilisateurConnu(jeton.sub))) {
        deps.journaliser({ appel: entrees.appel, sub: jeton.sub, refus: 'hub_user_unknown' });
        return refus(401, 'hub_user_unknown');
    }
    if (deps.mcpPermis && !(await deps.mcpPermis(jeton.sub))) {
        deps.journaliser({ appel: entrees.appel, sub: jeton.sub, refus: 'mcp_hors_plan' });
        return refus(403, 'mcp_hors_plan');
    }
    if (!deps.limite.autoriser(jeton.sub))
        return refus(429, 'trop_d_appels', { 'Retry-After': '30' });
    if (entrees.texte.length > CORPS_MAX_OCTETS) return refus(413, 'corps_trop_grand');

    let corps: unknown;
    try {
        corps = JSON.parse(entrees.texte);
    } catch {
        return {
            statut: 400,
            corps: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'json_invalide' } },
        };
    }

    const contexte: Contexte = {
        sub: jeton.sub,
        email: jeton.email,
        tenantId: jeton.tenantId,
        clientName: jeton.clientName,
        initiative: jeton.initiative,
        approbation: jeton.approbation,
    };
    const rendu = await traiterMessage(corps, contexte, deps.outils(contexte));
    if (rendu === null) return { statut: 202, corps: null };
    return { statut: 200, corps: rendu };
}
