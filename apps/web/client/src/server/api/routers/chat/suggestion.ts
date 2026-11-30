import { initModel, SUGGESTION_SYSTEM_PROMPT } from '@onlook/ai';
import { conversations } from '@onlook/db';
import type { ChatSuggestion } from '@onlook/models';
import { IA_MODELES, LLMProvider } from '@onlook/models';
import { ChatSuggestionsSchema } from '@onlook/models/chat';
import { convertToModelMessages, generateObject } from 'ai';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { contexteIaDe } from '@/server/ia/contexte';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { verifyConversationAccess } from '../project/helper';

export const suggestionsRouter = createTRPCRouter({
    generate: protectedProcedure
        .input(z.object({
            conversationId: z.string(),
            messages: z.array(z.object({
                role: z.enum(['user', 'assistant', 'system']),
                content: z.string(),
            })),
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
            const { object } = await generateObject({
                maxRetries: 0,
                model,
                schema: ChatSuggestionsSchema,
                messages: [
                    {
                        role: 'system',
                        content: SUGGESTION_SYSTEM_PROMPT,
                    },
                    ...convertToModelMessages(input.messages.map((m) => ({
                        role: m.role,
                        parts: [{ type: 'text', text: m.content }],
                    }))),
                    {
                        role: 'user',
                        content: 'Based on our conversation, what should I work on next to improve this page? Provide 3 specific, actionable suggestions. These should be realistic and achievable. Return the suggestions as a JSON object. DO NOT include any other text.',
                    },
                ],
                maxOutputTokens: 10000,
            });
            const suggestions = object.suggestions satisfies ChatSuggestion[];
            try {
                await ctx.db.update(conversations).set({
                    suggestions,
                }).where(eq(conversations.id, input.conversationId));
            } catch (error) {
                console.error('Error updating conversation suggestions:', error);
            }
            return suggestions;
        }),
});
