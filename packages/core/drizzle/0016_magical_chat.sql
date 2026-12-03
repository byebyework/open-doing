ALTER TABLE "tasks" ADD COLUMN "completed_at" timestamp with time zone;
UPDATE tasks SET completed_at = updated_at WHERE status = 'done' AND completed_at IS NULL;
