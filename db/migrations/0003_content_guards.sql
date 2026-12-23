-- 02 §2.1.6：paragraph_versions 只允许 INSERT；先收回写权限，再用触发器兜底。
REVOKE UPDATE, DELETE ON TABLE "public"."paragraph_versions" FROM PUBLIC;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "public"."paragraph_versions" FROM CURRENT_USER;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."paragraph_versions_reject_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'paragraph_versions 只允许 INSERT（02 §2.1.6）';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "paragraph_versions_immutable_guard"
BEFORE UPDATE OR DELETE ON "public"."paragraph_versions"
FOR EACH STATEMENT EXECUTE FUNCTION "public"."paragraph_versions_reject_mutation"();--> statement-breakpoint
-- 05 §3.2 C1：快照行的段落必须属于同一项目；paragraph_id 单列外键无法表达该约束。
CREATE OR REPLACE FUNCTION "public"."paragraph_versions_assert_project"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM "public"."paragraphs" AS p
     WHERE p.id = NEW.paragraph_id
       AND p.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'paragraph % 不属于项目 %', NEW.paragraph_id, NEW.project_id
      USING ERRCODE = '23503', CONSTRAINT = 'paragraph_versions_paragraph_project_fk';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "paragraph_versions_project_guard"
BEFORE INSERT ON "public"."paragraph_versions"
FOR EACH ROW EXECUTE FUNCTION "public"."paragraph_versions_assert_project"();
