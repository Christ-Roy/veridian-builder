/**
 * Appel HTTP au démon de l'atelier d'un projet (routes /v1/fs, /v1/git, /v1/tasks). Jeton court signé pour ce projet,
 * fourni par l'orchestrateur. Les statuts du démon sont traduits en erreurs MCP stables.
 */
import { McpErreur } from './protocole';

export interface SessionDemon {
    agentUrl: string;
    jeton: string;
}

const DELAI_MS = 15_000;

export async function appelDemon(
    f: typeof fetch,
    session: SessionDemon,
    chemin: string,
    corps: unknown,
): Promise<Record<string, unknown>> {
    let r: Response;
    try {
        r = await f(`${session.agentUrl.replace(/\/+$/, '')}${chemin}`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${session.jeton}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(corps ?? {}),
            signal: AbortSignal.timeout(DELAI_MS),
        });
    } catch {
        throw new McpErreur('atelier_injoignable', 503);
    }
    const donnee = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.ok) return donnee;
    throw traduire(r.status, typeof donnee.error === 'string' ? donnee.error : '');
}

function traduire(statut: number, code: string): McpErreur {
    if (statut === 401) return new McpErreur('atelier_jeton_refuse', 502);
    if (statut === 404) return new McpErreur('fichier_introuvable', 404);
    if (statut === 409)
        return new McpErreur(code === 'conflit' ? 'annulation_en_conflit' : 'existe_deja', 409);
    if (statut === 413) return new McpErreur('contenu_trop_grand', 413);
    if (statut === 403) return new McpErreur('chemin_refuse', 403);
    if (statut === 400) return new McpErreur('requete_refusee', 400);
    if (statut === 429) return new McpErreur('atelier_occupe', 429);
    return new McpErreur('atelier_erreur', 502);
}
