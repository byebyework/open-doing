DELETE FROM "api_keys";--> statement-breakpoint
ALTER TABLE "api_keys" DROP COLUMN "scopes";--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "tools" text[] DEFAULT '{}' NOT NULL;
