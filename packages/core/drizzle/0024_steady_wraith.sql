ALTER TABLE "workspaces" ADD COLUMN "prefix" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "next_task_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
DO $$
DECLARE
  w RECORD;
  base text;
  candidate text;
  suffix integer;
  suffix_text text;
BEGIN
  FOR w IN SELECT id, owner_id, slug FROM workspaces ORDER BY created_at, id LOOP
    base := upper(regexp_replace(w.slug, '[^A-Za-z0-9]', '', 'g'));
    base := substr(base, 1, 5);
    IF base = '' THEN
      base := 'WS';
    END IF;
    IF base !~ '^[A-Z]' THEN
      base := 'W' || substr(base, 1, 4);
    END IF;
    IF length(base) < 2 THEN
      base := base || 'WS';
    END IF;
    candidate := base;
    suffix := 2;
    WHILE EXISTS (SELECT 1 FROM workspaces WHERE owner_id = w.owner_id AND prefix = candidate) LOOP
      suffix_text := suffix::text;
      candidate := substr(base, 1, greatest(1, 5 - length(suffix_text))) || suffix_text;
      suffix := suffix + 1;
    END LOOP;
    UPDATE workspaces SET prefix = candidate WHERE id = w.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "prefix" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "number" integer;--> statement-breakpoint
WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at, id) AS n
  FROM tasks
)
UPDATE tasks SET number = numbered.n FROM numbered WHERE tasks.id = numbered.id;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
UPDATE workspaces
SET next_task_number = COALESCE(
  (SELECT max(tasks.number) + 1 FROM tasks WHERE tasks.workspace_id = workspaces.id),
  1
);--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_workspace_id_number_unique" ON "tasks" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_owner_id_prefix_unique" ON "workspaces" USING btree ("owner_id","prefix");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_prefix_format" CHECK ("workspaces"."prefix" ~ '^[A-Z][A-Z0-9]{1,4}$');
