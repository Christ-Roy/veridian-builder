import { boolean, customType, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { projects } from '../project/project';
import { users } from '../user/user';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Fichiers de l'app (aperçus de projet) stockés en base, sans S3. `bucket` + `chemin` désignent le fichier. Un fichier
 * `public` se lit sans session (aperçus de gabarits) ; les autres exigent l'accès au projet.
 */
export const fichiers = pgTable(
    'fichiers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bucket: text('bucket').notNull(),
        chemin: text('chemin').notNull(),
        type: text('type').notNull(),
        taille: integer('taille').notNull(),
        contenu: bytea('contenu').notNull(),
        public: boolean('public').notNull().default(false),
        projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
        proprietaireId: uuid('proprietaire_id').references(() => users.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (t) => [uniqueIndex('fichiers_bucket_chemin_idx').on(t.bucket, t.chemin), index('fichiers_projet_idx').on(t.projectId)],
);
