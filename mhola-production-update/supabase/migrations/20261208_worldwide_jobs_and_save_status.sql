ALTER TABLE public.jobs DROP CONSTRAINT jobs_status_check;
ALTER TABLE public.jobs ADD CONSTRAINT jobs_status_check CHECK (status = ANY (ARRAY['Draft'::text, 'Saved'::text, 'Saved — needs attention'::text, 'Waiting on seeker'::text, 'Ready for review'::text, 'Approved'::text]));

ALTER TABLE public.job_feed DROP CONSTRAINT job_feed_role_category_check;
ALTER TABLE public.job_feed ADD CONSTRAINT job_feed_role_category_check CHECK (role_category = ANY (ARRAY['data_analyst'::text, 'power_bi'::text, 'business_intelligence_analyst'::text, 'virtual_assistant'::text]));

ALTER TABLE public.job_feed DROP CONSTRAINT job_feed_source_check;
ALTER TABLE public.job_feed ADD CONSTRAINT job_feed_source_check CHECK (source = ANY (ARRAY['jobicy'::text, 'himalayas'::text, 'remotive'::text, 'remoteok'::text]));
