CREATE INDEX "document_versions_queued_created_idx" ON "document_versions" USING btree ("created_at") WHERE "document_versions"."status" = 'queued';--> statement-breakpoint
-- The worker's sweep must find versions stuck in `queued` (their job was never enqueued) in
-- every workspace, which RLS rightly hides from evidence_app. This function is the only
-- cross-tenant read the app role has: it runs as its owner (evidence_owner, not subject to
-- the tenant policies), returns IDs only, and everything the sweep does with them happens
-- in a normal tenant transaction.
CREATE FUNCTION public.stale_queued_versions(older_than interval, max_rows integer)
RETURNS TABLE (tenant_id uuid, document_id uuid, version_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT v.tenant_id, v.document_id, v.id
  FROM public.document_versions v
  WHERE v.status = 'queued' AND v.created_at < now() - older_than
  ORDER BY v.created_at
  LIMIT least(greatest(max_rows, 0), 1000)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stale_queued_versions(interval, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stale_queued_versions(interval, integer) TO evidence_app;
