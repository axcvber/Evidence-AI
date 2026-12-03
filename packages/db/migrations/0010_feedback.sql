CREATE TYPE "public"."feedback_rating" AS ENUM('up', 'down');--> statement-breakpoint
CREATE TYPE "public"."feedback_reason" AS ENUM('wrong', 'incomplete', 'bad_source', 'other');--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rating" "feedback_rating" NOT NULL,
	"reason" "feedback_reason",
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_message_unique" UNIQUE("message_id"),
	CONSTRAINT "feedback_reason_on_down" CHECK ("feedback"."reason" is null or "feedback"."rating" = 'down'),
	CONSTRAINT "feedback_comment_length" CHECK (char_length("feedback"."comment") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_message_fk" FOREIGN KEY ("tenant_id","message_id","user_id") REFERENCES "public"."messages"("tenant_id","id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "owner_only" ON "feedback" AS PERMISSIVE FOR ALL TO "evidence_app" USING ("feedback"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "feedback"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid)) WITH CHECK ("feedback"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid) and "feedback"."user_id" = (select nullif(current_setting('app.user_id', true), '')::uuid));