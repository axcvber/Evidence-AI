ALTER TYPE "public"."eval_case_type" ADD VALUE 'injection';--> statement-breakpoint
ALTER TABLE "eval_cases" ADD COLUMN "forbidden" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_forbidden" CHECK (("eval_cases"."type"::text = 'injection') = (cardinality("eval_cases"."forbidden") > 0));