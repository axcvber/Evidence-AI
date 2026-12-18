-- The Usage page (PHASES 5.5) needs numbers about every member's questions, but messages are
-- private to their author (owner_only RLS), even from admins. These two functions are the one
-- deliberate read path over them: they run as their owner, take NO tenant parameter (only the
-- caller's transaction tenant, like the RLS helpers, so they can't read another workspace and
-- return nothing without a tenant context), and return aggregates and anonymous question text,
-- never a user, conversation or message id. The API allows them to admins only (usage.view).

-- Counts and latency percentiles of the answers given in [from_ts, to_ts).
CREATE FUNCTION public.usage_question_stats(from_ts timestamptz, to_ts timestamptz)
RETURNS TABLE (
  questions bigint,
  answered bigint,
  not_found bigint,
  failed bigint,
  stopped bigint,
  latency_p50_ms integer,
  latency_p95_ms integer,
  first_token_p95_ms integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    count(*),
    count(*) FILTER (WHERE m.status = 'answered'),
    count(*) FILTER (WHERE m.status = 'not_found'),
    count(*) FILTER (WHERE m.status = 'failed'),
    count(*) FILTER (WHERE m.status = 'stopped'),
    round(percentile_cont(0.5) WITHIN GROUP (ORDER BY m.latency_ms))::integer,
    round(percentile_cont(0.95) WITHIN GROUP (ORDER BY m.latency_ms))::integer,
    round(percentile_cont(0.95) WITHIN GROUP (ORDER BY m.first_token_ms))::integer
  FROM public.messages m
  WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND m.role = 'assistant'
    AND m.created_at >= from_ts AND m.created_at < to_ts
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.usage_question_stats(timestamptz, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.usage_question_stats(timestamptz, timestamptz) TO evidence_app;--> statement-breakpoint

-- The questions the documents couldn't answer in [from_ts, to_ts), most asked first: the
-- standalone query retrieval used (a follow-up reads on its own), grouped case- and
-- space-insensitively, shown in its latest spelling and cut to 500 characters.
CREATE FUNCTION public.usage_unanswered_questions(
  from_ts timestamptz,
  to_ts timestamptz,
  max_rows integer
)
RETURNS TABLE (question text, times_asked bigint, askers bigint, last_asked_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    left((array_agg(btrim(m.search_query) ORDER BY m.created_at DESC))[1], 500),
    count(*),
    count(DISTINCT m.user_id),
    max(m.created_at)
  FROM public.messages m
  WHERE m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND m.role = 'assistant'
    AND m.status = 'not_found'
    AND btrim(coalesce(m.search_query, '')) <> ''
    AND m.created_at >= from_ts AND m.created_at < to_ts
  GROUP BY lower(regexp_replace(btrim(m.search_query), '\s+', ' ', 'g'))
  ORDER BY count(*) DESC, max(m.created_at) DESC
  LIMIT least(greatest(max_rows, 1), 50)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.usage_unanswered_questions(timestamptz, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.usage_unanswered_questions(timestamptz, timestamptz, integer) TO evidence_app;
