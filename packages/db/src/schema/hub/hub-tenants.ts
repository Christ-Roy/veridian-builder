import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Plan posé par le Hub pour une organisation (CONTRAT-HUB §5.1-5.2). Le Hub est la source, cette table en est la copie. */
export const hubTenants = pgTable('hub_tenants', {
    hubTenantId: text('hub_tenant_id').primaryKey(),
    ownerEmail: text('owner_email'),
    plan: text('plan').notNull().default('freemium'),
    planSource: text('plan_source').notNull().default('hub'),
    miseAJourAt: timestamp('mise_a_jour_at', { withTimezone: true }).defaultNow().notNull(),
});
