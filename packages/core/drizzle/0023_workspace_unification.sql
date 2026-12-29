ALTER TABLE "teams" RENAME TO "workspaces";--> statement-breakpoint
ALTER TABLE "workspaces" RENAME CONSTRAINT "teams_slug_unique" TO "workspaces_slug_unique";--> statement-breakpoint
ALTER INDEX "teams_join_code_unique" RENAME TO "workspaces_join_code_unique";--> statement-breakpoint
ALTER TABLE "workspaces" RENAME CONSTRAINT "teams_owner_id_users_id_fk" TO "workspaces_owner_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspaces" RENAME CONSTRAINT "teams_pkey" TO "workspaces_pkey";--> statement-breakpoint
ALTER TABLE "team_memberships" RENAME TO "workspace_memberships";--> statement-breakpoint
ALTER TABLE "workspace_memberships" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace_memberships" RENAME CONSTRAINT "team_memberships_team_id_user_id_unique" TO "workspace_memberships_workspace_id_user_id_unique";--> statement-breakpoint
ALTER INDEX "team_memberships_user_id_idx" RENAME TO "workspace_memberships_user_id_idx";--> statement-breakpoint
ALTER TABLE "workspace_memberships" RENAME CONSTRAINT "team_memberships_team_id_teams_id_fk" TO "workspace_memberships_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_memberships" RENAME CONSTRAINT "team_memberships_user_id_users_id_fk" TO "workspace_memberships_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_memberships" RENAME CONSTRAINT "team_memberships_pkey" TO "workspace_memberships_pkey";--> statement-breakpoint
ALTER TABLE "team_invites" RENAME TO "workspace_invites";--> statement-breakpoint
ALTER TABLE "workspace_invites" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace_invites" ADD COLUMN "role" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_invites" ADD COLUMN "project_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER INDEX "team_invites_pending_team_invitee_unique" RENAME TO "workspace_invites_pending_workspace_invitee_unique";--> statement-breakpoint
ALTER TABLE "workspace_invites" RENAME CONSTRAINT "team_invites_team_id_teams_id_fk" TO "workspace_invites_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_invites" RENAME CONSTRAINT "team_invites_invitee_id_users_id_fk" TO "workspace_invites_invitee_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_invites" RENAME CONSTRAINT "team_invites_invited_by_id_users_id_fk" TO "workspace_invites_invited_by_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_invites" RENAME CONSTRAINT "team_invites_pkey" TO "workspace_invites_pkey";--> statement-breakpoint
ALTER TABLE "team_join_requests" RENAME TO "workspace_join_requests";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" ADD COLUMN "role" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_join_requests" ADD COLUMN "project_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER INDEX "team_join_requests_pending_team_user_unique" RENAME TO "workspace_join_requests_pending_workspace_user_unique";--> statement-breakpoint
ALTER INDEX "team_join_requests_user_id_idx" RENAME TO "workspace_join_requests_user_id_idx";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" RENAME CONSTRAINT "team_join_requests_team_id_teams_id_fk" TO "workspace_join_requests_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" RENAME CONSTRAINT "team_join_requests_user_id_users_id_fk" TO "workspace_join_requests_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" RENAME CONSTRAINT "team_join_requests_responded_by_id_users_id_fk" TO "workspace_join_requests_responded_by_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_join_requests" RENAME CONSTRAINT "team_join_requests_pkey" TO "workspace_join_requests_pkey";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "default_workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_default_workspace_id_workspaces_id_fk" FOREIGN KEY ("default_workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
DO $$
DECLARE
  u RECORD;
  base_slug text;
  candidate text;
  suffix integer;
  new_workspace_id uuid;
  new_join_code text;
BEGIN
  FOR u IN SELECT id, username, name FROM users ORDER BY created_at, id LOOP
    base_slug := lower(regexp_replace(u.username, '[^A-Za-z0-9]+', '', 'g'));
    IF base_slug = '' THEN
      base_slug := 'ws';
    END IF;
    candidate := base_slug;
    suffix := 2;
    WHILE EXISTS (SELECT 1 FROM workspaces WHERE slug = candidate) LOOP
      candidate := base_slug || '-' || suffix;
      suffix := suffix + 1;
    END LOOP;
    LOOP
      new_join_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM workspaces WHERE join_code = new_join_code);
    END LOOP;
    new_workspace_id := gen_random_uuid();
    INSERT INTO workspaces (id, name, slug, join_code, join_code_enabled, owner_id)
    VALUES (
      new_workspace_id,
      COALESCE(NULLIF(u.name, ''), u.username) || '的工作空间',
      candidate,
      new_join_code,
      false,
      u.id
    );
    INSERT INTO workspace_memberships (id, workspace_id, user_id, role)
    VALUES (gen_random_uuid(), new_workspace_id, u.id, 'owner');
    UPDATE users SET default_workspace_id = new_workspace_id WHERE id = u.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
UPDATE "projects"
SET "workspace_id" = COALESCE(
  "team_id",
  (SELECT "default_workspace_id" FROM "users" WHERE "users"."id" = "projects"."owner_id")
);--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_team_or_owner_check";--> statement-breakpoint
DROP INDEX "projects_team_id_slug_unique";--> statement-breakpoint
DROP INDEX "projects_owner_id_slug_unique";--> statement-breakpoint
DROP INDEX "projects_owner_id_idx";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_team_id_teams_id_fk";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_owner_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "team_id";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "owner_id";--> statement-breakpoint
CREATE UNIQUE INDEX "projects_workspace_id_slug_unique" ON "projects" USING btree ("workspace_id","slug");--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
UPDATE "tags"
SET "workspace_id" = COALESCE(
  "team_id",
  (SELECT "default_workspace_id" FROM "users" WHERE "users"."id" = "tags"."owner_id")
);--> statement-breakpoint
ALTER TABLE "tags" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT "tags_team_or_owner_check";--> statement-breakpoint
DROP INDEX "tags_team_id_name_unique";--> statement-breakpoint
DROP INDEX "tags_owner_id_name_unique";--> statement-breakpoint
DROP INDEX "tags_team_id_idx";--> statement-breakpoint
DROP INDEX "tags_owner_id_idx";--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT "tags_team_id_teams_id_fk";--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT "tags_owner_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "tags" DROP COLUMN "team_id";--> statement-breakpoint
ALTER TABLE "tags" DROP COLUMN "owner_id";--> statement-breakpoint
CREATE UNIQUE INDEX "tags_workspace_id_name_unique" ON "tags" USING btree ("workspace_id","name");--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
UPDATE "tasks"
SET "workspace_id" = COALESCE(
  (SELECT "workspace_id" FROM "projects" WHERE "projects"."id" = "tasks"."project_id"),
  (SELECT "default_workspace_id" FROM "users" WHERE "users"."id" = "tasks"."created_by_id")
);--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
DROP INDEX "tasks_space_type_idx";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "space_type";--> statement-breakpoint
UPDATE "documents" SET "location_type" = 'workspace' WHERE "location_type" = 'team';--> statement-breakpoint
ALTER TABLE "documents" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER INDEX "documents_team_id_idx" RENAME TO "documents_workspace_id_idx";--> statement-breakpoint
ALTER TABLE "documents" RENAME CONSTRAINT "documents_team_id_teams_id_fk" TO "documents_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_space_check";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_location_check" CHECK ((
        ("documents"."location_type" = 'private' AND "documents"."owner_id" IS NOT NULL AND "documents"."workspace_id" IS NULL)
        OR ("documents"."location_type" = 'workspace' AND "documents"."workspace_id" IS NOT NULL AND "documents"."owner_id" IS NULL)
        OR ("documents"."location_type" = 'project' AND "documents"."location_project_id" IS NOT NULL AND "documents"."workspace_id" IS NOT NULL)
      ));--> statement-breakpoint
ALTER TABLE "notifications" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "notifications" RENAME CONSTRAINT "notifications_team_id_teams_id_fk" TO "notifications_workspace_id_workspaces_id_fk";--> statement-breakpoint
UPDATE "notifications"
SET "workspace_id" = (
  SELECT "default_workspace_id" FROM "users" WHERE "users"."id" = "notifications"."user_id"
)
WHERE "workspace_id" IS NULL;--> statement-breakpoint
ALTER TABLE "api_keys" RENAME COLUMN "team_id" TO "workspace_id";--> statement-breakpoint
ALTER TABLE "api_keys" RENAME CONSTRAINT "api_keys_team_id_teams_id_fk" TO "api_keys_workspace_id_workspaces_id_fk";--> statement-breakpoint
CREATE TABLE "workspace_guest_projects" (
	"membership_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	CONSTRAINT "workspace_guest_projects_membership_id_project_id_pk" PRIMARY KEY("membership_id","project_id")
);--> statement-breakpoint
ALTER TABLE "workspace_guest_projects" ADD CONSTRAINT "workspace_guest_projects_membership_id_workspace_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."workspace_memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_guest_projects" ADD CONSTRAINT "workspace_guest_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_guest_projects_project_id_idx" ON "workspace_guest_projects" USING btree ("project_id");
