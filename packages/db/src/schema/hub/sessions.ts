import { relations } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../user/user';

/**
 * Session de l'app ouverte après l'OIDC du Hub. Le cookie porte `id` (signé) ; `sid` est le `sid` du Hub, pour que la
 * déconnexion back-channel retrouve la bonne session. Révoquer = poser `revoked_at`, jamais supprimer.
 */
export const sessions = pgTable(
    'sessions',
    {
        id: text('id').primaryKey(),
        userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
        sid: text('sid'),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
    },
    (t) => [index('sessions_user_idx').on(t.userId), index('sessions_sid_idx').on(t.sid)],
);

export const sessionsRelations = relations(sessions, ({ one }) => ({
    user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));
