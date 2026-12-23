DROP INDEX "paragraph_versions_source_paragraph_uq";--> statement-breakpoint
DROP INDEX "paragraph_versions_source_position_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "paragraph_versions_source_paragraph_uq" ON "paragraph_versions" USING btree ("project_id","source_type","source_id","paragraph_id");--> statement-breakpoint
CREATE UNIQUE INDEX "paragraph_versions_source_position_uq" ON "paragraph_versions" USING btree ("project_id","source_type","source_id","position");