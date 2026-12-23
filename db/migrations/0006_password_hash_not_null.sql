CREATE TABLE "member_removal_events" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text NOT NULL,
	"removed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
UPDATE "users" SET "password_hash" = '!unusable-password-hash' WHERE "password_hash" IS NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "password_hash" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "member_removal_events" ADD CONSTRAINT "member_removal_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_removal_events" ADD CONSTRAINT "member_removal_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_removal_events_project_user_removed_idx" ON "member_removal_events" USING btree ("project_id","user_id","removed_at");--> statement-breakpoint
CREATE INDEX "member_removal_events_user_idx" ON "member_removal_events" USING btree ("user_id");