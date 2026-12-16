ALTER TABLE "hub_tenants" ADD COLUMN "hub_version" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hub_tenants" ADD COLUMN "nom" text;--> statement-breakpoint
ALTER TABLE "hub_tenants" ADD COLUMN "type" text;