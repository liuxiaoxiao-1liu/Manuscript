CREATE TABLE "paragraph_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"paragraph_id" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"position" integer NOT NULL,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"is_tombstone" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paragraph_versions_source_type_check" CHECK ("paragraph_versions"."source_type" in ('branch_commit', 'main_revision')),
	CONSTRAINT "paragraph_versions_position_check" CHECK ("paragraph_versions"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "paragraph_versions" ADD CONSTRAINT "paragraph_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paragraph_versions" ADD CONSTRAINT "paragraph_versions_paragraph_id_paragraphs_id_fk" FOREIGN KEY ("paragraph_id") REFERENCES "public"."paragraphs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "paragraph_versions_source_paragraph_uq" ON "paragraph_versions" USING btree ("source_type","source_id","paragraph_id");--> statement-breakpoint
CREATE UNIQUE INDEX "paragraph_versions_source_position_uq" ON "paragraph_versions" USING btree ("source_type","source_id","position");--> statement-breakpoint
CREATE INDEX "paragraph_versions_source_order_idx" ON "paragraph_versions" USING btree ("project_id","source_type","source_id","position");--> statement-breakpoint
CREATE INDEX "paragraph_versions_paragraph_idx" ON "paragraph_versions" USING btree ("paragraph_id","source_type","source_id");