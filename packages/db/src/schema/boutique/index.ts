import { relations } from 'drizzle-orm';
import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { projects } from '../project';
import { users } from '../user/user';

/**
 * Boutique reliée à un projet (docs/CONTRAT-BOUTIQUE.md) : Builder en est le back-office et ne parle qu'à son API.
 * La clé privée du site n'est jamais stockée en clair : `clePriveeChiffree` est un AES-256-GCM (iv.tag.chiffré en
 * base64url) sous la clé maîtresse BOUTIQUES_CLE, qui ne vit que dans une Variable Nomad.
 */
export const boutiques = pgTable(
    'boutiques',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projetId: uuid('projet_id')
            .notNull()
            .references(() => projects.id, {
                onDelete: 'cascade',
                onUpdate: 'cascade',
            }),
        /** origine de l'API de la boutique (https), limitée aux origines autorisées par BOUTIQUES_API_AUTORISEES */
        apiUrl: text('api_url').notNull(),
        /** identifiant du site chez la boutique (journal et affichage seulement, la clé fait l'identité) */
        site: text('site').notNull(),
        clePublique: text('cle_publique').notNull(),
        clePriveeChiffree: text('cle_privee_chiffree').notNull(),
        relieeParId: uuid('reliee_par_id').references(() => users.id, {
            onDelete: 'set null',
            onUpdate: 'cascade',
        }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [uniqueIndex('boutiques_projet_unique').on(table.projetId)],
).enableRLS();

export const boutiqueRelations = relations(boutiques, ({ one }) => ({
    projet: one(projects, {
        fields: [boutiques.projetId],
        references: [projects.id],
    }),
}));

export type Boutique = typeof boutiques.$inferSelect;
