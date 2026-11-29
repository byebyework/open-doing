CREATE TABLE "project_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"blocker_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_dependencies_no_self" CHECK ("project_dependencies"."blocker_id" <> "project_dependencies"."blocked_id")
);
--> statement-breakpoint
ALTER TABLE "project_dependencies" ADD CONSTRAINT "project_dependencies_blocker_id_projects_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_dependencies" ADD CONSTRAINT "project_dependencies_blocked_id_projects_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_dependencies_pair_unique" ON "project_dependencies" USING btree ("blocker_id","blocked_id");--> statement-breakpoint
CREATE INDEX "project_dependencies_blocked_id_idx" ON "project_dependencies" USING btree ("blocked_id");