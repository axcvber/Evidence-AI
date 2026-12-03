ALTER TABLE "documents" ADD COLUMN "acl_pending_since" timestamp with time zone;--> statement-breakpoint
-- Nothing set acl_pending before this migration; any such row gets a time so the sweep finds it.
UPDATE "documents" SET "acl_pending_since" = now() WHERE "acl_pending";--> statement-breakpoint
CREATE INDEX "documents_acl_pending_since_idx" ON "documents" USING btree ("acl_pending_since") WHERE "documents"."acl_pending";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_acl_pending_since" CHECK ("documents"."acl_pending" = ("documents"."acl_pending_since" is not null));--> statement-breakpoint
-- The worker's sweep must find documents whose sharing change was never copied onto their
-- chunks (the job was never enqueued, or failed every attempt) in every workspace. Like
-- stale_queued_versions (0007): runs as its owner, returns IDs only, and everything the sweep
-- does with them happens in a normal tenant transaction.
CREATE FUNCTION public.stale_acl_pending_documents(older_than interval, max_rows integer)
RETURNS TABLE (tenant_id uuid, document_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT d.tenant_id, d.id
  FROM public.documents d
  WHERE d.acl_pending AND d.acl_pending_since < now() - older_than
  ORDER BY d.acl_pending_since
  LIMIT least(greatest(max_rows, 0), 1000)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stale_acl_pending_documents(interval, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stale_acl_pending_documents(interval, integer) TO evidence_app;
