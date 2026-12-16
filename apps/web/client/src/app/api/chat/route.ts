import { api } from '@/trpc/server';
import { trackEvent } from '@/utils/analytics/server';
import { createRootAgentStream } from '@onlook/ai';
import { toDbMessage } from '@onlook/db';
import { ChatType, type ChatMessage, type ChatMetadata } from '@onlook/models';
import type { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { contexteIaDe, type UtilisateurAvecIdentiteHub } from '@/server/ia/contexte';
import { db } from '@onlook/db/src/client';
import { attendOutilsDuNavigateur, estNouvelleDemande } from '@/server/mcp/cycle-tour';
import { fermerTourPourConversation, ouvrirTourPourMessage } from '@/server/mcp/service';
import { checkMessageLimit, decrementUsage, errorHandler, getSessionUser, incrementUsage } from './helpers';
import { reponseErreurChat } from './helpers/reponse';
import { conversationAccessible } from './helpers/acces';

export async function POST(req: NextRequest) {
    try {
        const user = await getSessionUser(req);
        if (!user) {
            return new Response(JSON.stringify({
                error: 'Session expirée. Reconnectez-vous.',
                code: 401
            }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        const usageCheckResult = await checkMessageLimit(req);
        if (usageCheckResult.exceeded) {
            trackEvent({
                distinctId: user.id,
                event: 'message_limit_exceeded',
                properties: {
                    usage: usageCheckResult.usage,
                },
            });
            return new Response(JSON.stringify({
                error: 'Limite de messages atteinte.',
                code: 402,
                usage: usageCheckResult.usage,
            }), {
                status: 402,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        // `return await` : sans lui, un rejet de streamResponse échappait à ce catch et Next répondait un 500 nu
        // (le chat n'affichait que « Error », mesuré en prod le 30/11).
        return await streamResponse(req, user);
    } catch (error: unknown) {
        console.error('Error in chat', error);
        return reponseErreurChat(error);
    }
}

export const streamResponse = async (req: NextRequest, user: UtilisateurAvecIdentiteHub) => {
    const body = await req.json();
    const { messages, chatType, conversationId } = body as {
        messages: ChatMessage[],
        chatType: ChatType,
        conversationId: string,
    };
    // Updating the usage record and rate limit is done here to avoid
    // abuse in the case where a single user sends many concurrent requests.
    // If the call below fails, the user will not be penalized.
    let usageRecord: {
        usageRecordId: string | undefined;

    } | null = null;

    // La conversation doit être à l'utilisateur AVANT tout appel à l'IA (16/12 : la conversation d'un autre lançait le
    // modèle, seule l'écriture finale était refusée).
    if (typeof conversationId !== 'string' || !(await conversationAccessible(db, user.id, conversationId))) {
        return new Response(JSON.stringify({ error: 'conversation_introuvable' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
        });
    }
    try {
        const lastUserMessage = messages.findLast((message) => message.role === 'user');
        const traceId = lastUserMessage?.id ?? uuidv4();

        if (chatType === ChatType.EDIT) {
            usageRecord = await incrementUsage(req, traceId);
        }
        // Un tour = une demande de l'utilisateur, toutes étapes comprises. Les outils s'exécutent dans le navigateur : chaque
        // étape revient ici avec ses résultats (dernier message de l'assistant). Le 30/11, chaque requête ouvrait et fermait
        // son tour : les écritures du navigateur tombaient entre deux tours (« fichiers du tour : 0 », pas d'annulation).
        // Seul un nouveau message de l'utilisateur ouvre un tour.
        if (estNouvelleDemande(messages)) {
            await ouvrirTourPourMessage(db, user.id, conversationId);
        }
        const stream = createRootAgentStream({
            chatType,
            contexte: contexteIaDe(user, conversationId),
            messages,
        });
        return stream.toUIMessageStreamResponse<ChatMessage>(
            {
                originalMessages: messages,
                generateMessageId: () => uuidv4(),
                messageMetadata: ({ part }) => {
                    return {
                        createdAt: new Date(),
                        conversationId,
                        context: [],
                        checkpoints: [],
                        finishReason: part.type === 'finish-step' ? part.finishReason : undefined,
                        usage: part.type === 'finish-step' ? part.usage : undefined,
                    } satisfies ChatMetadata;
                },
                onFinish: async ({ messages: finalMessages, responseMessage }) => {
                    // Fin de la RÉPONSE (pas d'une étape) : le tour se ferme (commit de fin). Une réponse qui attend un outil
                    // du navigateur continue par une nouvelle requête : le tour reste ouvert pour ses écritures.
                    if (!attendOutilsDuNavigateur(responseMessage)) {
                        await fermerTourPourConversation(db, user.id, conversationId);
                    }
                    const messagesToStore = finalMessages
                        .filter(msg =>
                            (msg.role === 'user' || msg.role === 'assistant')
                        )
                        .map(msg => toDbMessage(msg, conversationId));

                    await api.chat.message.replaceConversationMessages({
                        conversationId,
                        messages: messagesToStore,
                    });
                },
                onError: (error) => {
                    // Réponse en erreur : le tour se ferme aussi (sans attendre l'expiration).
                    void fermerTourPourConversation(db, user.id, conversationId);
                    return errorHandler(error);
                },
            }
        );
    } catch (error) {
        console.error('Error in streamResponse setup', error);
        // If there was an error setting up the stream and we incremented usage, revert it
        if (usageRecord) {
            await decrementUsage(req, usageRecord);
        }
        throw error;
    }
}
