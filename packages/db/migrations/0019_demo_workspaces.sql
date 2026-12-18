CREATE TABLE "demo_workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_label" text NOT NULL,
	"slug" text NOT NULL,
	"persona_user_ids" jsonb NOT NULL,
	"access_code_label" text,
	"is_template" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_workspaces_tenantId_unique" UNIQUE("tenant_id"),
	CONSTRAINT "demo_workspaces_userLabel_unique" UNIQUE("user_label"),
	CONSTRAINT "demo_workspaces_slug_unique" UNIQUE("slug"),
	CONSTRAINT "demo_workspaces_template_shape" CHECK ("demo_workspaces"."is_template" = ("demo_workspaces"."expires_at" is null) and "demo_workspaces"."is_template" = ("demo_workspaces"."access_code_label" is null))
);
--> statement-breakpoint
ALTER TABLE "demo_workspaces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "demo_workspaces_one_template" ON "demo_workspaces" USING btree ("is_template") WHERE "demo_workspaces"."is_template";--> statement-breakpoint
CREATE POLICY "auth_full_access" ON "demo_workspaces" AS PERMISSIVE FOR ALL TO "evidence_auth" USING (true) WITH CHECK (true);--> statement-breakpoint
-- An operator record, not tenant data: like site_access_codes (0016), the app role loses the
-- default access 0001 gives it, and only the auth role (the demo:* CLI and the API's expiry
-- job) may use it.
REVOKE ALL ON "demo_workspaces" FROM evidence_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "demo_workspaces" TO evidence_auth;
