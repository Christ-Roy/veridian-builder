import { relations } from 'drizzle-orm';
import { customType, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { projects } from '../project';
import { users } from '../user/user';

/** Octets bruts (colonne bytea). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
    dataType() {
        return 'bytea';
    },
});

/** `en_ligne` sert les fichiers ; `depubliee` répond 404 sans rien effacer (on repasse en ligne en republiant). */
export const PUBLICATION_ETATS = ['en_ligne', 'depubliee'] as const;
export type PublicationEtat = (typeof PUBLICATION_ETATS)[number];

/**
 * Un site publié par projet. `version` est la version servie, `version_precedente` la précédente (retour arrière).
 * La bascule d'une version à l'autre est une seule mise à jour de cette ligne, donc atomique.
 */
export const publications = pgTable('publications', {
    id: uuid('id').primaryKey().defaultRandom(),
    projetId: uuid('projet_id').notNull().references(() => projects.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    slug: text('slug').notNull(),
    version: integer('version').notNull(),
    versionPrecedente: integer('version_precedente'),
    etat: text('etat').$type<PublicationEtat>().notNull(),
    auteurId: uuid('auteur_id').references(() => users.id, { onDelete: 'set null', onUpdate: 'cascade' }),
    publieLe: timestamp('publie_le', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
    uniqueIndex('publications_projet_unique').on(table.projetId),
    uniqueIndex('publications_slug_unique').on(table.slug),
]).enableRLS();

/** Fichiers d'une version. Un chemin n'existe qu'une fois par (publication, version). */
export const publicationFichiers = pgTable('publication_fichiers', {
    id: uuid('id').primaryKey().defaultRandom(),
    publicationId: uuid('publication_id').notNull().references(() => publications.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    version: integer('version').notNull(),
    chemin: text('chemin').notNull(),
    typeMime: text('type_mime').notNull(),
    contenu: bytea('contenu').notNull(),
    taille: integer('taille').notNull(),
    empreinte: text('empreinte').notNull(),
}, (table) => [
    uniqueIndex('publication_fichiers_version_chemin_unique').on(table.publicationId, table.version, table.chemin),
    index('publication_fichiers_publication_version_idx').on(table.publicationId, table.version),
]).enableRLS();

export const publicationRelations = relations(publications, ({ one, many }) => ({
    projet: one(projects, { fields: [publications.projetId], references: [projects.id] }),
    fichiers: many(publicationFichiers),
}));

export const publicationFichiersRelations = relations(publicationFichiers, ({ one }) => ({
    publication: one(publications, { fields: [publicationFichiers.publicationId], references: [publications.id] }),
}));

export type Publication = typeof publications.$inferSelect;
export type PublicationFichier = typeof publicationFichiers.$inferSelect;
