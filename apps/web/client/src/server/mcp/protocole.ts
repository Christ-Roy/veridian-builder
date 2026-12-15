/**
 * Protocole MCP (Streamable HTTP, réponse JSON) de l'app Builder. Traite un message JSON-RPC 2.0 déjà authentifié
 * (jeton du Hub vérifié par la route). Méthodes : initialize, ping, tools/list, tools/call. Pas de SSE, pas de lot.
 *
 * Une erreur d'outil rend `isError: true` avec le code d'erreur dans le texte (CONTRAT-MCP : `error.data.error` ou
 * message). Une erreur de protocole rend une erreur JSON-RPC.
 */
import { z } from 'zod';

export const VERSION_PROTOCOLE = '2025-06-18';
export const VERSION_APP = '1';

export class McpErreur extends Error {
    readonly code: string;
    readonly statut: number;
    constructor(code: string, statut: number, message?: string) {
        super(message ?? code);
        this.code = code;
        this.statut = statut;
    }
}

export interface Contexte {
    /** hub_user_id : identifiant de l'utilisateur (users.id = sub du Hub) */
    sub: string;
    email?: string;
    /** espace choisi, présent seulement si le Hub l'a signé et vérifié */
    tenantId?: string;
    clientName?: string;
    /** claims du Hub pour une écriture approuvée hors de Builder (fenêtre du Hub, IA du CRM) */
    initiative?: string;
    approbation?: string;
}

export interface Outil {
    nom: string;
    description: string;
    /** schéma d'entrée (JSON Schema généré pour tools/list) */
    entree: z.ZodType;
    /** true : l'outil ne change rien (readOnlyHint honnête relayé au Hub et au client). */
    lecture: boolean;
    /** true : l'outil modifie les fichiers du projet, donc exige un tour ouvert (destructiveHint). */
    ecriture: boolean;
    /** true : retire ou remplace quelque chose de visible sans toucher aux fichiers (destructiveHint, sans tour) */
    destructif?: boolean;
    /** reçoit les arguments bruts : l'outil les valide lui-même (McpErreur `arguments_invalides` sinon) */
    executer: (args: unknown, contexte: Contexte) => Promise<unknown>;
}

const MAX_CORPS_JSON = 64 * 1024;

type Json = Record<string, unknown>;

export function erreurRpc(id: unknown, code: number, message: string, data?: Json): Json {
    return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

/** Schéma d'entrée publiable : côté entrée (avant transformations), un type non représentable devient « any » ; un
 * schéma illisible ne casse jamais tools/list (objet libre, la procédure valide de toute façon). */
function schemaJson(entree: z.ZodType): Json {
    try {
        return z.toJSONSchema(entree, { io: 'input', unrepresentable: 'any' }) as Json;
    } catch {
        return { type: 'object' };
    }
}

export function definitionsOutils(outils: Outil[]): Json[] {
    return outils.map((o) => ({
        name: o.nom,
        description: o.description,
        inputSchema: schemaJson(o.entree),
        annotations: {
            readOnlyHint: o.lecture,
            destructiveHint: o.ecriture || o.destructif === true,
        },
    }));
}

/** Rend la réponse JSON-RPC, ou null pour une notification (aucune réponse attendue). */
export async function traiterMessage(
    corps: unknown,
    contexte: Contexte,
    outils: Outil[],
): Promise<Json | null> {
    if (JSON.stringify(corps ?? null).length > MAX_CORPS_JSON)
        return erreurRpc(null, -32600, 'message_trop_grand');
    if (!corps || typeof corps !== 'object' || Array.isArray(corps))
        return erreurRpc(null, -32600, 'requete_invalide');
    const m = corps as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    if (m.jsonrpc !== '2.0' || typeof m.method !== 'string')
        return erreurRpc(m.id, -32600, 'requete_invalide');
    const estNotification = m.id === undefined;
    const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Json;

    if (estNotification) return null;

    switch (m.method) {
        case 'initialize':
            return {
                jsonrpc: '2.0',
                id: m.id,
                result: {
                    protocolVersion: VERSION_PROTOCOLE,
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: { name: 'veridian-builder', version: VERSION_APP },
                },
            };
        case 'ping':
            return { jsonrpc: '2.0', id: m.id, result: {} };
        case 'tools/list':
            return { jsonrpc: '2.0', id: m.id, result: { tools: definitionsOutils(outils) } };
        case 'tools/call':
            return appelOutil(m.id, params, contexte, outils);
        default:
            return erreurRpc(m.id, -32601, 'methode_inconnue');
    }
}

async function appelOutil(
    id: unknown,
    params: Json,
    contexte: Contexte,
    outils: Outil[],
): Promise<Json> {
    const nom = typeof params.name === 'string' ? params.name : '';
    const outil = outils.find((o) => o.nom === nom);
    if (!outil) return erreurRpc(id, -32602, 'outil_inconnu');
    try {
        const donnee = await outil.executer(params.arguments ?? {}, contexte);
        const texte = JSON.stringify(donnee);
        return {
            jsonrpc: '2.0',
            id,
            result: {
                content: [{ type: 'text', text: texte }],
                structuredContent: donnee as Json,
                isError: false,
            },
        };
    } catch (e) {
        if (e instanceof McpErreur) return resultatErreur(id, e.code);
        return resultatErreur(id, 'interne');
    }
}

function resultatErreur(id: unknown, code: string): Json {
    return {
        jsonrpc: '2.0',
        id,
        result: {
            content: [{ type: 'text', text: JSON.stringify({ error: code }) }],
            isError: true,
        },
    };
}
