CREATE TYPE "public"."answer_status" AS ENUM('answered', 'not_found', 'failed', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."message_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_tenant_id_user_unique" UNIQUE("tenant_id","id","user_id")
);
--> statement-breakpoint
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "message_role" NOT NULL,
	"content" text NOT NULL,
	"status" "answer_status",
	"search_query" text,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text,
	"fell_back" boolean DEFAULT false NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"latency_ms" integer,
	"first_token_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_status_for_assistant" CHECK (("messages"."role" = 'assistant') = ("messages"."status" is not null)),
	CONSTRAINT "messages_counts_non_negative" CHECK ("messages"."input_tokens" >= 0 and "messages"."output_tokens" >= 0 and "messages"."cost_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_membership_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."memberships"("tenant_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id","user_id") REFERENCES "public"."conversations"("tenant_id","id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_tenant_user_updated_idx" ON "conversations" USING btree ("tenant_id","user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_conversation_created_idx" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE POLICY "owner_only" ON "conversations" AS PERMISSIVE FOR ALL TO "evidence_app" USING ("conversations"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "conversations"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK ("conversations"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "conversations"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "owner_only" ON "messages" AS PERMISSIVE FOR ALL TO "evidence_app" USING ("messages"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "messages"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK ("messages"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "messages"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid));