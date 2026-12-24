CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX "branches_project_idx";--> statement-breakpoint
DROP INDEX "comments_mr_idx";--> statement-breakpoint
DROP INDEX "invitations_project_idx";--> statement-breakpoint
DROP INDEX "paragraph_versions_source_order_idx";--> statement-breakpoint
CREATE INDEX "branches_project_created_idx" ON "branches" USING btree ("project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "comments_mr_created_idx" ON "comments" USING btree ("mr_id","created_at","id");--> statement-breakpoint
CREATE INDEX "comments_mr_round_created_idx" ON "comments" USING btree ("mr_id","round_number","created_at","id");--> statement-breakpoint
CREATE INDEX "comments_body_trgm_idx" ON "comments" USING gin ("body" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "invitations_invitee_pending_idx" ON "invitations" USING btree ("invitee_identity_type","normalized_value","expires_at","id");--> statement-breakpoint
CREATE INDEX "invitations_project_pending_idx" ON "invitations" USING btree ("project_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "notifications_user_occurred_idx" ON "notifications" USING btree ("user_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "paragraph_versions_content_trgm_idx" ON "paragraph_versions" USING gin ("content" gin_trgm_ops);