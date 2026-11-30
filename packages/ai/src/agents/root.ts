import type { ToolCall } from '@ai-sdk/provider-utils';
import { ChatType, IA_MODELES, LLMProvider, type ChatMessage } from '@onlook/models';
import { NoSuchToolError, generateObject, smoothStream, stepCountIs, streamText, type ToolSet } from 'ai';
import { convertToStreamMessages, getAskModeSystemPrompt, getCreatePageSystemPrompt, getSystemPrompt, getToolSetFromType, initModel, type IaContexte } from '../index';

export const createRootAgentStream = ({
    chatType,
    contexte,
    messages,
}: {
    chatType: ChatType;
    contexte: IaContexte;
    messages: ChatMessage[];
}) => {
    const { model, maxOutputTokens } = initModel({
        provider: LLMProvider.VERIDIAN_HUB,
        model: IA_MODELES.AUTO,
        contexte,
    });
    const systemPrompt = getSystemPromptFromType(chatType);
    const toolSet = getToolSetFromType(chatType);
    return streamText({
        messages: convertToStreamMessages(messages),
        model,
        maxOutputTokens,
        system: systemPrompt,
        tools: toolSet,
        stopWhen: stepCountIs(20),
        experimental_repairToolCall: creerRepairToolCall(contexte),
        experimental_transform: smoothStream(),
    });
}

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
}

export const creerRepairToolCall = (contexte: IaContexte) =>
    async ({ toolCall, tools, error }: { toolCall: ToolCall<string, unknown>, tools: ToolSet, error: Error }) => {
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

        const { model } = initModel({
            provider: LLMProvider.VERIDIAN_HUB,
            model: IA_MODELES.AUTO,
            contexte,
        });

        const { object: repairedArgs } = await generateObject({
            model,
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
