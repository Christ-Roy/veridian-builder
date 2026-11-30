import { initModel } from '@onlook/ai';
import {
    conversationInsertSchema,
    conversations,
    conversationUpdateSchema,
    fromDbConversation
} from '@onlook/db';
import { IA_MODELES, LLMProvider } from '@onlook/models';
import { generateText } from 'ai';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { contexteIaDe } from '@/server/ia/contexte';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { verifyConversationAccess, verifyProjectAccess } from '../project/helper';

export const conversationRouter = createTRPCRouter({
    getAll: protectedProcedure
        .input(z.object({ projectId: z.string() }))
        .query(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const dbConversations = await ctx.db.query.conversations.findMany({
                where: eq(conversations.projectId, input.projectId),
                orderBy: (conversations, { desc }) => [desc(conversations.updatedAt)],
            });
            return dbConversations.map((conversation) => fromDbConversation(conversation));
        }),
    get: protectedProcedure
        .input(z.object({ conversationId: z.string() }))
        .query(async ({ ctx, input }) => {
            await verifyConversationAccess(ctx.db, ctx.user.id, input.conversationId);
            const conversation = await ctx.db.query.conversations.findFirst({
                where: eq(conversations.id, input.conversationId),
            });
            if (!conversation) {
                throw new Error('Conversation not found');
            }
            return fromDbConversation(conversation);
        }),
    upsert: protectedProcedure
        .input(conversationInsertSchema)
        .mutation(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const [conversation] = await ctx.db.insert(conversations).values(input).returning();
            if (!conversation) {
                throw new Error('Conversation not created');
            }
            return fromDbConversation(conversation);
        }),
    update: protectedProcedure
        .input(conversationUpdateSchema)
        .mutation(async ({ ctx, input }) => {
            if (!input.id) {
                throw new Error('Conversation id is required');
            }
            await verifyConversationAccess(ctx.db, ctx.user.id, input.id);
            const [conversation] = await ctx.db.update({
                ...conversations,
                updatedAt: new Date(),
            }).set(input)
                .where(eq(conversations.id, input.id)).returning();
            if (!conversation) {
                throw new Error('Conversation not updated');
            }
            return fromDbConversation(conversation);
        }),
    delete: protectedProcedure
        .input(z.object({
            conversationId: z.string()
        }))
        .mutation(async ({ ctx, input }) => {
            await verifyConversationAccess(ctx.db, ctx.user.id, input.conversationId);
            await ctx.db.delete(conversations).where(eq(conversations.id, input.conversationId));
        }),
    generateTitle: protectedProcedure
        .input(z.object({
            conversationId: z.string(),
            content: z.string(),
        }))
        .mutation(async ({ ctx, input }) => {
            await verifyConversationAccess(ctx.db, ctx.user.id, input.conversationId);
            const { model } = initModel({
                provider: LLMProvider.VERIDIAN_HUB,
                model: IA_MODELES.AUTO,
                contexte: contexteIaDe(ctx.user, input.conversationId),
                // Appel décidé par l'app (titre, nom, suggestions) : automatique, refusé en mode abonnement.
                initiative: 'automatique',
            });

            const MAX_NAME_LENGTH = 50;
            const result = await generateText({
                maxRetries: 0,
                model,
                prompt: `Generate a concise and meaningful conversation title (2-4 words maximum) that reflects the main purpose or theme of the conversation based on user's creation prompt. Generate only the conversation title, nothing else. Keep it short and descriptive. User's creation prompt: <prompt>${input.content}</prompt>`,
                maxOutputTokens: 50,
            });

            const generatedName = result.text.trim();
            if (generatedName && generatedName.length > 0 && generatedName.length <= MAX_NAME_LENGTH) {
                await ctx.db.update(conversations).set({
                    displayName: generatedName,
                }).where(eq(conversations.id, input.conversationId));
                return generatedName;
            }

            console.error('Error generating conversation title', result);
            return null;
        }),
});
