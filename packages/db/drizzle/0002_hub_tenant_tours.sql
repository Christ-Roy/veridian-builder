CREATE TABLE "ecritures_ia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tour_id" uuid NOT NULL,
	"chemin" text NOT NULL,
	"octets" integer NOT NULL,
	"ecrit_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tours_ia" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"projet_id" uuid NOT NULL,
	"hub_tenant_id" varchar NOT NULL,
	"ouvert_le" timestamp with time zone DEFAULT now() NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"ferme_le" timestamp with time zone,
	"commit_debut" varchar(64),
	"commit_fin" varchar(64)
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "hub_tenant_id" varchar;--> statement-breakpoint
ALTER TABLE "ecritures_ia" ADD CONSTRAINT "ecritures_ia_tour_id_tours_ia_id_fk" FOREIGN KEY ("tour_id") REFERENCES "public"."tours_ia"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tours_ia" ADD CONSTRAINT "tours_ia_user_id_users_hub_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("hub_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tours_ia" ADD CONSTRAINT "tours_ia_projet_id_projects_id_fk" FOREIGN KEY ("projet_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ecritures_ia_tour_idx" ON "ecritures_ia" USING btree ("tour_id");--> statement-breakpoint
CREATE INDEX "tours_ia_user_projet_idx" ON "tours_ia" USING btree ("user_id","projet_id");
