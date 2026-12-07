CREATE TABLE "boutiques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projet_id" uuid NOT NULL,
	"api_url" text NOT NULL,
	"site" text NOT NULL,
	"cle_publique" text NOT NULL,
	"cle_privee_chiffree" text NOT NULL,
	"reliee_par_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "boutiques" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boutiques" ADD CONSTRAINT "boutiques_projet_id_projects_id_fk" FOREIGN KEY ("projet_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "boutiques" ADD CONSTRAINT "boutiques_reliee_par_id_users_hub_user_id_fk" FOREIGN KEY ("reliee_par_id") REFERENCES "public"."users"("hub_user_id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "boutiques_projet_unique" ON "boutiques" USING btree ("projet_id");