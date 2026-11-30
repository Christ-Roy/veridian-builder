// Point d'extension des mails. Resend retiré : les envois passeront par Notifuse (lot à venir).
// Tant qu'il n'est pas branché, l'envoi est une no-op journalisée (jamais un échec silencieux).
export interface MessageMail {
    to: string;
    subject: string;
    html?: string;
}

export type EnvoiMail = (message: MessageMail) => Promise<void>;

export const envoyerMail: EnvoiMail = async (message) => {
    console.warn(`[mail non envoyé, Notifuse pas encore branché] ${message.subject} -> ${message.to}`);
};
