import { api } from "@/trpc/client";
import { makeAutoObservable } from "mobx";
import type { EditorEngine } from "../engine";
import type { ChatMessage } from "@onlook/models";

export class ApiManager {
    constructor(private editorEngine: EditorEngine) {
        makeAutoObservable(this);
    }

    async getConversationMessages(conversationId: string): Promise<ChatMessage[]> {
        return await api.chat.message.getAll.query({ conversationId });
    }
}