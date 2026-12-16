import { verifyConversationAccess } from '@/server/api/routers/project/helper';

type Base = Parameters<typeof verifyConversationAccess>[0];

/**
 * La conversation est-elle à l'utilisateur (via son projet) ? Le chat la vérifie AVANT tout appel à l'IA (16/12 : la
 * conversation d'un autre lançait le modèle, seule l'écriture finale était refusée). Identifiant mal formé : non.
 */
export async function conversationAccessible(db: Base, userId: string, conversationId: string): Promise<boolean> {
    try {
        await verifyConversationAccess(db, userId, conversationId);
        return true;
    } catch {
        return false;
    }
}
