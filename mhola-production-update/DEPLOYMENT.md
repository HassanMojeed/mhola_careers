# mhola_careers update bundle

Prepared source package for the existing Vercel project `mhola_careers`; **not deployed**.

## Completed and verified locally / in Supabase

- Supabase migration `application_stage_history_status` was applied to project `vwpmplsebddydgmispcs` (version `20261208214618`) and the live `jobs_status_check` was read back with all tracker stages.
- Node syntax checks and regression tests passed for eligibility, Himalayas normalization/query behavior, source attribution/application-link preservation, source runtime cadence and function entry wiring.
- The frontend source/inline-script match, bundle gzip round-trip, and archive integrity checks passed.

## Still required before Vercel deployment

- Signed-in browser flow and real per-user save/stage persistence were not end-to-end tested; there was no test account/session available.
- The new Supabase Edge Function has not been deployed or invoked against live provider APIs. Current production feed remains Jobicy/Remote OK until that is done.
- Recheck Vercel routing/environment variables and run signed-in smoke tests on a preview before production promotion.

Do not deploy/promote this bundle until those checks pass. Keep the existing project and production domain; do not create a new Vercel project.
