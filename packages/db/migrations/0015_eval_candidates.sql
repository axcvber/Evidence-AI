CREATE TYPE "public"."eval_candidate_status" AS ENUM('open', 'added', 'dismissed');--> statement-breakpoint
CREATE TABLE "eval_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"shared_by" uuid,
	"question" text NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer" text NOT NULL,
	"answer_status" "answer_status" NOT NULL,
	"source_chunk_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"ask_as_group_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"feedback_reason" "feedback_reason",
	"comment" text,
	"status" "eval_candidate_status" DEFAULT 'open' NOT NULL,
	"eval_case_id" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eval_candidates_message_unique" UNIQUE("message_id"),
	CONSTRAINT "eval_candidates_added_case" CHECK (("eval_candidates"."status" = 'added') = ("eval_candidates"."eval_case_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "eval_candidates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "eval_candidates" ADD CONSTRAINT "eval_candidates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_candidates" ADD CONSTRAINT "eval_candidates_shared_by_users_id_fk" FOREIGN KEY ("shared_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_candidates" ADD CONSTRAINT "eval_candidates_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eval_candidates_status_idx" ON "eval_candidates" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "eval_candidates" AS PERMISSIVE FOR ALL TO "evidence_app" USING ("eval_candidates"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid)) WITH CHECK ("eval_candidates"."tenant_id" = (select nullif(current_setting('app.tenant_id', true), '')::uuid));