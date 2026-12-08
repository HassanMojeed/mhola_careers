-- International applicant eligibility, role matching and private refresh diagnostics.
-- Existing job rows and user-owned jobs are not deleted or rewritten by this migration.

ALTER TABLE public.job_feed
  DROP CONSTRAINT IF EXISTS job_feed_role_category_check;
ALTER TABLE public.job_feed
  ADD CONSTRAINT job_feed_role_category_check CHECK (role_category = ANY (ARRAY[
    'virtual_assistant',
    'data_analyst',
    'power_bi',
    'power_bi_developer',
    'power_bi_consultant',
    'business_intelligence_analyst',
    'business_intelligence_developer',
    'bi_developer',
    'reporting_analyst',
    'commercial_analyst',
    'operations_analyst',
    'customer_insights_analyst',
    'revenue_analyst',
    'data_reporting_analyst',
    'analytics_specialist',
    'dashboard_developer'
  ]));

ALTER TABLE public.job_feed
  ADD COLUMN IF NOT EXISTS feed_status text NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS remote_type text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS eligibility_tier text,
  ADD COLUMN IF NOT EXISTS eligibility_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS eligible_countries text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS eligible_regions text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS excluded_countries text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS timezone_requirement text,
  ADD COLUMN IF NOT EXISTS timezone_overlap text,
  ADD COLUMN IF NOT EXISTS timezone_overlap_hours numeric,
  ADD COLUMN IF NOT EXISTS candidate_timezone_support text,
  ADD COLUMN IF NOT EXISTS sponsorship_available boolean,
  ADD COLUMN IF NOT EXISTS relocation_available boolean,
  ADD COLUMN IF NOT EXISTS employer_country text,
  ADD COLUMN IF NOT EXISTS employer_url text,
  ADD COLUMN IF NOT EXISTS employer_credibility_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employer_origin_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS role_relevance_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS match_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS match_level text NOT NULL DEFAULT 'unscored',
  ADD COLUMN IF NOT EXISTS match_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS salary_min numeric,
  ADD COLUMN IF NOT EXISTS salary_max numeric,
  ADD COLUMN IF NOT EXISTS salary_currency text,
  ADD COLUMN IF NOT EXISTS salary_period text,
  ADD COLUMN IF NOT EXISTS source_attribution text,
  ADD COLUMN IF NOT EXISTS dedupe_key text;

-- Legacy active rows have not yet passed the revised evidence pipeline; keep them out of Main until refreshed.
UPDATE public.job_feed
SET feed_status = 'needs_verification',
    verification_status = 'unknown',
    verified_at = '-infinity'::timestamptz
WHERE is_active AND feed_status = 'inactive';

ALTER TABLE public.job_feed
  ADD CONSTRAINT job_feed_feed_status_check CHECK (feed_status = ANY (ARRAY['main','needs_verification','rejected','inactive'])),
  ADD CONSTRAINT job_feed_remote_type_check CHECK (remote_type = ANY (ARRAY['fully_remote','hybrid','onsite','relocation','unknown'])),
  ADD CONSTRAINT job_feed_eligibility_tier_check CHECK (eligibility_tier IS NULL OR eligibility_tier = ANY (ARRAY['tier1','tier2','tier3','tier4','tier5'])),
  ADD CONSTRAINT job_feed_origin_status_check CHECK (employer_origin_status = ANY (ARRAY['international','africa_based','unknown'])),
  ADD CONSTRAINT job_feed_verification_status_check CHECK (verification_status = ANY (ARRAY['confirmed_active','source_current','temporarily_unavailable','failed_verification','unknown','closed','expired','aged_out_of_source_window'])),
  ADD CONSTRAINT job_feed_role_score_check CHECK (role_relevance_score BETWEEN 0 AND 100),
  ADD CONSTRAINT job_feed_match_score_check CHECK (match_score BETWEEN 0 AND 100),
  ADD CONSTRAINT job_feed_employer_credibility_check CHECK (employer_credibility_score BETWEEN 0 AND 100);

CREATE INDEX IF NOT EXISTS job_feed_publication_verification_idx
  ON public.job_feed (published_at DESC, verified_at DESC)
  WHERE is_active = true AND feed_status IN ('main','needs_verification');
CREATE INDEX IF NOT EXISTS job_feed_score_idx
  ON public.job_feed (match_score DESC, published_at DESC)
  WHERE is_active = true AND feed_status = 'main';
CREATE INDEX IF NOT EXISTS job_feed_dedupe_idx
  ON public.job_feed (dedupe_key) WHERE is_active = true AND dedupe_key IS NOT NULL;

-- Main and needs-verification results are available to signed-in job seekers, but diagnostics/raw payloads are not.
DROP POLICY IF EXISTS job_feed_authenticated_read ON public.job_feed;
CREATE POLICY job_feed_authenticated_read ON public.job_feed
  FOR SELECT TO authenticated
  USING (
    is_active = true
    AND feed_status IN ('main','needs_verification')
    AND (feed_status = 'needs_verification' OR eligibility_tier IN ('tier1','tier2','tier3','tier4'))
    AND (
      published_at >= now() - interval '30 days'
      OR (published_at >= now() - interval '45 days' AND feed_status = 'main' AND verification_status = 'confirmed_active')
    )
    AND verified_at >= now() - interval '18 hours'
    AND (expires_at IS NULL OR expires_at > now())
  );

ALTER TABLE public.job_feed_sync
  ADD COLUMN IF NOT EXISTS needs_verification_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extended_listings_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_run_id uuid;

CREATE TABLE IF NOT EXISTS public.job_feed_refresh_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','partial','failed')),
  source_stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  pipeline_stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text
);
CREATE INDEX IF NOT EXISTS job_feed_refresh_runs_started_idx
  ON public.job_feed_refresh_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS public.job_feed_candidate_audit (
  source text NOT NULL,
  source_id text NOT NULL,
  run_id uuid,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  title text,
  company text,
  source_url text,
  application_url text,
  published_at timestamptz,
  source_location text,
  employer_country text,
  decision text NOT NULL DEFAULT 'rejected' CHECK (decision IN ('main','needs_verification','rejected','temporarily_unavailable','closed','inactive','duplicate')),
  rejection_reason text,
  reason_codes text[] NOT NULL DEFAULT ARRAY[]::text[],
  normalized_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (source,source_id)
);
CREATE INDEX IF NOT EXISTS job_feed_candidate_audit_run_idx
  ON public.job_feed_candidate_audit (run_id,decision);
CREATE INDEX IF NOT EXISTS job_feed_candidate_audit_seen_idx
  ON public.job_feed_candidate_audit (last_seen_at DESC);

-- Detailed refresh records are service-role-only. Ordinary seekers cannot query these tables.
ALTER TABLE public.job_feed_refresh_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_feed_candidate_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_feed_refresh_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.job_feed_candidate_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.job_feed_refresh_runs TO service_role;
GRANT ALL ON public.job_feed_candidate_audit TO service_role;

CREATE TABLE IF NOT EXISTS public.job_feed_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.job_feed_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_feed_admins FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.job_feed_admins TO service_role;

-- If the application currently has exactly one account, grant its existing owner the requested admin diagnostics view.
-- New users are not automatically admins; no client-side policy permits self-promotion.
WITH one_existing_user AS (
  SELECT id FROM auth.users ORDER BY created_at LIMIT 2
)
INSERT INTO public.job_feed_admins (user_id)
SELECT id FROM one_existing_user
WHERE (SELECT count(*) FROM one_existing_user) = 1
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.job_feed_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.job_feed_admins WHERE user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.job_feed_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.job_feed_is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.job_feed_admin_get_diagnostics(p_run_limit integer DEFAULT 12, p_candidate_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_runs integer := LEAST(GREATEST(COALESCE(p_run_limit,12),1),50);
  v_candidates integer := LEAST(GREATEST(COALESCE(p_candidate_limit,100),1),250);
  v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.job_feed_admins WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Not authorized to view job-feed diagnostics' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'runs', COALESCE((
      SELECT jsonb_agg(to_jsonb(r)) FROM (
        SELECT id,started_at,completed_at,status,source_stats,pipeline_stats,error_message
        FROM public.job_feed_refresh_runs ORDER BY started_at DESC LIMIT v_runs
      ) r
    ),'[]'::jsonb),
    'candidates', COALESCE((
      SELECT jsonb_agg(to_jsonb(c)) FROM (
        SELECT source,source_id,last_seen_at,title,company,source_url,application_url,published_at,
               source_location,employer_country,decision,rejection_reason,reason_codes,normalized_payload
        FROM public.job_feed_candidate_audit
        ORDER BY last_seen_at DESC LIMIT v_candidates
      ) c
    ),'[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.job_feed_admin_get_diagnostics(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.job_feed_admin_get_diagnostics(integer,integer) TO authenticated;
