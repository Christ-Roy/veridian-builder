import { relations } from 'drizzle-orm';
import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { projectInvitations } from '../project';
import { usageRecords } from '../subscription';
import { subscriptions } from '../subscription/subscription';
import { userSettings } from './settings';
import { userCanvases } from './user-canvas';
import { userProjects } from './user-project';

/** Organisation Hub telle que lue au dernier jeton (copie : le Hub reste la source). */
export type OrgCopie = { id: string; nom: string; role: string };

/**
 * Copie locale d'un utilisateur du Hub (CONTRAT-HUB §3.8). La clé est le `sub` du Hub (`hub_user_id`). Seul le callback
 * OIDC écrit ici : email, nom, organisations. Aucune création d'identité côté app.
 */
export const users = pgTable('users', {
    id: uuid('hub_user_id').primaryKey(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    displayName: text('display_name'),
    avatarUrl: text('avatar_url'),
    email: text('email').notNull(),
    orgs: jsonb('orgs').$type<OrgCopie[]>().notNull().default([]),
    dernierAcces: timestamp('dernier_acces', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    stripeCustomerId: text('stripe_customer_id'),
    githubInstallationId: text('github_installation_id'),
});

export const usersRelations = relations(users, ({ many, one }) => ({
    userCanvases: many(userCanvases),
    userProjects: many(userProjects),
    userSettings: one(userSettings),
    subscriptions: many(subscriptions),
    usageRecords: many(usageRecords),
    projectInvitations: many(projectInvitations),
}));

export const userInsertSchema = createInsertSchema(users);
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
