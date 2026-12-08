-- Make the UI's full application tracker stage set persistable.
-- The timestamped event history remains stored in jobs.analysis.tracking_events.
ALTER TABLE public.jobs
  DROP CONSTRAINT IF EXISTS jobs_status_check;

ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_status_check CHECK (status = ANY (ARRAY[
    'Draft'::text,
    'Saved'::text,
    'Saved — needs attention'::text,
    'Waiting on seeker'::text,
    'Drafting'::text,
    'Ready for review'::text,
    'Approved'::text,
    'Applied'::text,
    'Assessment'::text,
    'Interview'::text,
    'Offer'::text,
    'Rejected'::text,
    'Withdrawn'::text
  ]));
