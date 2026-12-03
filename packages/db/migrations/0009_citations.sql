CREATE TYPE "public"."citation_check" AS ENUM('not_needed', 'verified', 'failed');--> statement-breakpoint
CREATE TYPE "public"."citation_verdict" AS ENUM('supported', 'partial', 'unsupported', 'invalid_source', 'unverified');--> statement-breakpoint
CREATE TABLE "citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"source_number" smallint NOT NULL,
	"chunk_id" uuid,
	"sentence_start" integer NOT NULL,
	"sentence_end" integer NOT NULL,
	"verdict" "citation_verdict" NOT NULL,
	"supported" boolean GENERATED ALWAYS AS (verdict = 'supported') STORED NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citations_sentence_range" CHECK ("citations"."sentence_start" >= 0 and "citations"."sentence_end" > "citations"."sentence_start" and "citations"."source_number" >= 1)
);
--> statement-breakpoint
ALTER TABLE "citations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "citation_check" "citation_check";--> statement-breakpoint
-- The citations FK needs this key, so it comes first (drizzle-kit put it after).
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_user_unique" UNIQUE("tenant_id","id","user_id");--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_message_fk" FOREIGN KEY ("tenant_id","message_id","user_id") REFERENCES "public"."messages"("tenant_id","id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "citations_message_idx" ON "citations" USING btree ("message_id");--> statement-breakpoint
CREATE POLICY "owner_only" ON "citations" AS PERMISSIVE FOR ALL TO "evidence_app" USING ("citations"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "citations"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK ("citations"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "citations"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid));