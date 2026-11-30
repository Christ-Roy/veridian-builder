import { creerVerifieur, RefusIdentite } from './verifieur-relais';

// Faux relais du Hub pour les tests : vérifie l'en-tête Authorization et l'assertion JWT, puis rejoue
// un flux SSE au format OpenAI. Le mode se lit dans le dernier message utilisateur (« MODE:xxx »).
export const CLE_TEST = 'cle-fournisseur-de-test';
export const SECRET_TEST = 'secret-identite-de-test-trente-deux-octets';

export interface RequeteRelais {
    corps: Record<string, unknown>;
    entetes: Record<string, string>;
}

export interface FauxRelais {
    url: string;
    requetes: RequeteRelais[];
    arreter: () => void;
    // Mode abonnement du Hub : tout appel « automatique » est refusé (403 initiative_utilisateur_requise).
    abonnement: boolean;
}

const TEXTE_REPONSE = ['Bon', 'jour', ' Robert'];

function dernierMessageUtilisateur(corps: Record<string, unknown>): string {
    const messages = (corps.messages ?? []) as { role: string; content: unknown }[];
    const dernier = [...messages].reverse().find((m) => m.role === 'user');
    if (!dernier) return '';
    if (typeof dernier.content === 'string') return dernier.content;
    return JSON.stringify(dernier.content);
}

const sse = (morceaux: unknown[]): string =>
    morceaux.map((m) => `data: ${JSON.stringify(m)}\n\n`).join('') + 'data: [DONE]\n\n';

const morceauTexte = (contenu: string, fin = false) => ({
    id: 'cmpl-test',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'veridian-auto',
    choices: [{ index: 0, delta: fin ? {} : { role: 'assistant', content: contenu }, finish_reason: fin ? 'stop' : null }],
    ...(fin && { usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } }),
});

function flux(morceaux: unknown[]): Response {
    return new Response(sse(morceaux), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function erreur(status: number, code: string, message = 'erreur du relais'): Response {
    return Response.json({ error: { message, type: 'relais', code } }, { status });
}

export function demarrerFauxRelais(): FauxRelais {
    const requetes: RequeteRelais[] = [];
    const etat: FauxRelais = { url: '', requetes, arreter: () => {}, abonnement: false };
    // Un seul vérifieur pour tout le serveur : sa mémoire des jti est ce qui refuse un rejeu.
    let verifier: ReturnType<typeof creerVerifieur> | null = null;
    let urlBase = '';

    const serveur = Bun.serve({
        port: 0,
        async fetch(req) {
            const url = new URL(req.url);
            if (req.method !== 'POST' || url.pathname !== '/api/ia/v1/chat/completions') {
                return new Response('introuvable', { status: 404 });
            }
            const entetes = Object.fromEntries(req.headers.entries());
            const corps = (await req.json()) as Record<string, unknown>;
            requetes.push({ corps, entetes });

            if (req.headers.get('authorization') !== `Bearer ${CLE_TEST}`) {
                return erreur(401, 'cle_refusee', 'clé refusée');
            }
            try {
                // L'audience attendue est celle de ce serveur, connue après le démarrage.
                verifier ??= creerVerifieur(SECRET_TEST, `${urlBase}/api/ia/v1`);
                const charge = verifier(req.headers.get('x-veridian-ia-identite'));
                if (etat.abonnement && charge.initiative !== 'utilisateur') {
                    return erreur(403, 'initiative_utilisateur_requise', "Cette action automatique demande une clé d'API.");
                }
            } catch (e) {
                if (e instanceof RefusIdentite) return erreur(401, 'identite_refusee', 'identité refusée');
                throw e;
            }

            const mode = dernierMessageUtilisateur(corps).match(/MODE:(\w+)/)?.[1] ?? 'texte';
            switch (mode) {
                case 'sans_moteur':
                    return erreur(402, 'sans_moteur', 'aucun moteur branché');
                case 'initiative':
                    return erreur(403, 'initiative_utilisateur_requise', 'initiative');
                case 'acces':
                    return erreur(403, 'acces_refuse', 'acces');
                case 'hors_branchement':
                    return erreur(409, 'modele_hors_branchement', 'votre IA branchée est X');
                case 'limite':
                    return erreur(429, 'trop_de_demandes', 'limite');
                case 'indisponible':
                    return erreur(503, 'modeles_indisponibles', 'indisponible');
                default:
                    break;
            }

            const outils = Array.isArray(corps.tools) ? corps.tools : [];
            if (outils.length > 0) {
                return flux([
                    {
                        id: 'cmpl-test',
                        object: 'chat.completion.chunk',
                        created: 0,
                        model: 'veridian-auto',
                        choices: [{
                            index: 0,
                            delta: {
                                role: 'assistant',
                                tool_calls: [{
                                    index: 0,
                                    id: 'call_test_1',
                                    type: 'function',
                                    function: { name: 'lire_fichier', arguments: '{"chemin":"src/app.tsx"}' },
                                }],
                            },
                            finish_reason: null,
                        }],
                    },
                    {
                        id: 'cmpl-test',
                        object: 'chat.completion.chunk',
                        created: 0,
                        model: 'veridian-auto',
                        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
                        usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
                    },
                ]);
            }

            return flux([
                ...TEXTE_REPONSE.map((t) => morceauTexte(t)),
                morceauTexte('', true),
            ]);
        },
    });
    urlBase = `http://localhost:${serveur.port}`;
    etat.url = urlBase;
    etat.arreter = () => serveur.stop(true);
    return etat;
}
