import { index, integer, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { projects } from '../project/project';
import { users } from '../user/user';

/**
 * Tour d'écriture de l'IA : une fenêtre ouverte par une action authentifiée de l'utilisateur dans Builder (message du chat,
 * clic « Construire »). Seules les écritures des outils MCP d'un tour ouvert, pour ce projet et ce propriétaire, passent.
 * Glissante : chaque écriture prolonge `expire_le` de 10 min. Le commit de début (snapshot) se prend à l'ouverture ;
 * `commit_fin` est le commit du tour, à annuler par revert.
 */
export const toursIa = pgTable(
    'tours_ia',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
        projetId: uuid('projet_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
        /** espace Hub du jeton qui a ouvert le tour : le tour ne vaut que pour cet espace */
        hubTenantId: varchar('hub_tenant_id').notNull(),
        ouvertLe: timestamp('ouvert_le', { withTimezone: true }).defaultNow().notNull(),
        expireLe: timestamp('expire_le', { withTimezone: true }).notNull(),
        fermeLe: timestamp('ferme_le', { withTimezone: true }),
        commitDebut: varchar('commit_debut', { length: 64 }),
        commitFin: varchar('commit_fin', { length: 64 }),
    },
    (t) => [index('tours_ia_user_projet_idx').on(t.userId, t.projetId)],
);

/** Journal des écritures d'un tour (chemin et taille seulement, jamais le contenu). */
export const ecrituresIa = pgTable(
    'ecritures_ia',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        tourId: uuid('tour_id').notNull().references(() => toursIa.id, { onDelete: 'cascade' }),
        chemin: text('chemin').notNull(),
        octets: integer('octets').notNull(),
        ecritLe: timestamp('ecrit_le', { withTimezone: true }).defaultNow().notNull(),
    },
    (t) => [index('ecritures_ia_tour_idx').on(t.tourId)],
);
