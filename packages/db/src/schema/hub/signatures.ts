import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Signatures HMAC v2 déjà servies : une signature ne vaut qu'une fois (un rejeu est refusé). */
export const signaturesVues = pgTable('signatures_vues', {
    cle: text('cle').primaryKey(),
    expireLe: timestamp('expire_le', { withTimezone: true }).notNull(),
});
