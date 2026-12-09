CREATE TABLE "site_access_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_access_codes_label_unique" UNIQUE("label"),
	CONSTRAINT "site_access_codes_codeHash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
ALTER TABLE "site_access_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "auth_full_access" ON "site_access_codes" AS PERMISSIVE FOR ALL TO "evidence_auth" USING (true) WITH CHECK (true);--> statement-breakpoint
-- A gate credential, not tenant data: like sessions (0003), the app role loses the default
-- access 0001 gives it, and only the auth role (the API's gate and the access:* CLI) may use it.
REVOKE ALL ON "site_access_codes" FROM evidence_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "site_access_codes" TO evidence_auth;
