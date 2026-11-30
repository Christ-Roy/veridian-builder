import type { ToolSet } from 'ai';
import { generateObject, NoSuchToolError, smoothStream, stepCountIs, streamText } from 'ai';

import type { ChatMessage } from '@onlook/models';
import { ChatType, IA_MODELES, LLMProvider } from '@onlook/models';

import type { IaContexte } from '../index';
import type { ToolCall } from '@ai-sdk/provider-utils';
import {
    convertToStreamMessages,
    getAskModeSystemPrompt,
    getCreatePageSystemPrompt,
    getSystemPrompt,
    getToolSetFromType,
    initModel,
} from '../index';

export const createRootAgentStream = ({
    chatType,
    contexte,
    messages,
}: {
    chatType: ChatType;
    contexte: IaContexte;
    messages: ChatMessage[];
}) => {
    // Le seul tour « utilisateur » : il naît du message envoyé par la personne (route /api/chat).
    const { model, maxOutputTokens } = initModel({
        provider: LLMProvider.VERIDIAN_HUB,
        model: IA_MODELES.AUTO,
        contexte,
        initiative: 'utilisateur',
    });
    const systemPrompt = getSystemPromptFromType(chatType);
    const toolSet = getToolSetFromType(chatType);
    return streamText({
        messages: convertToStreamMessages(messages),
        model,
        maxOutputTokens,
        system: systemPrompt,
        tools: toolSet,
        maxRetries: 0,
        stopWhen: stepCountIs(20),
        experimental_repairToolCall: creerRepairToolCall(contexte),
        experimental_transform: smoothStream(),
    });
};

const getSystemPromptFromType = (chatType: ChatType): string => {
    switch (chatType) {
        case ChatType.CREATE:
            return getCreatePageSystemPrompt();
        case ChatType.ASK:
            return getAskModeSystemPrompt();
        case ChatType.EDIT:
        default:
            return getSystemPrompt();
    }
};

export const creerRepairToolCall =
    (contexte: IaContexte) =>
    async ({
        toolCall,
        tools,
        error,
    }: {
        toolCall: ToolCall<string, unknown>;
        tools: ToolSet;
        error: Error;
    }) => {
        if (NoSuchToolError.isInstance(error)) {
            throw new Error(
                `Tool "${toolCall.toolName}" not found. Available tools: ${Object.keys(tools).join(', ')}`,
            );
        }
        const tool = tools[toolCall.toolName];
        if (!tool?.inputSchema) {
            throw new Error(`Tool "${toolCall.toolName}" has no input schema`);
        }

        console.warn(
            `Invalid parameter for tool ${toolCall.toolName} with args ${JSON.stringify(toolCall.input)}, attempting to fix`,
        );

        // Réparation décidée par l'app, pas par la personne : automatique.
        const { model } = initModel({
            provider: LLMProvider.VERIDIAN_HUB,
            model: IA_MODELES.AUTO,
            contexte,
            initiative: 'automatique',
        });

        const { object: repairedArgs } = await generateObject({
            model,
            maxRetries: 0,
            schema: tool.inputSchema,
            prompt: [
                `The model tried to call the tool "${toolCall.toolName}"` +
                    ` with the following arguments:`,
                JSON.stringify(toolCall.input),
                `The tool accepts the following schema:`,
                JSON.stringify(tool?.inputSchema),
                'Please fix the inputs. Return the fixed inputs as a JSON object, DO NOT include any other text.',
            ].join('\n'),
        });

        return {
            type: 'tool-call' as const,
            toolCallId: toolCall.toolCallId,
            toolName: toolCall.toolName,
            input: JSON.stringify(repairedArgs),
        };
    };
