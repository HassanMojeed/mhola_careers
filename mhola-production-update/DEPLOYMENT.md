# mhola_careers update bundle

Source package for the existing Vercel project `mhola_careers`. The Supabase Edge Function is deployed; the frontend bundle has **not** been deployed to Vercel.

## Deployed: Edge Function

- `refresh-job-feed`, version 19, project `vwpmplsebddydgmispcs`, deployed 2026-12-09 at 23:56 UTC with `verify_jwt` off.
- It runs from the existing cron job `northstar_job_feed_refresh` (minutes 7, 27 and 47 of every hour), which posts with the `apikey` and `x-northstar-refresh-secret` headers.
- The deployed file is one minified line of 45,562 characters, SHA-256 `211994b269f802e02a094b8dd852a8ed6eb365e168a253270dfd00a24ee28af4`, built from `supabase/functions/refresh-job-feed/index.ts`.
- The two calls made right after the deploy, at 23:56:20 and 23:56:40, and the 00:07 cron run all finished with `success` and no provider failures. The first fetched Jobicy; the other two skipped it under the hourly guard.

### Rebuilding the bundle

```
npx esbuild@0.24.0 mhola-production-update/supabase/functions/refresh-job-feed/index.ts \
  --bundle --format=esm --platform=neutral --target=es2022 --minify --outfile=bundle.raw.js
npx terser@5.51.4 bundle.raw.js --module --ecma 2020 \
  --compress passes=3,toplevel --mangle toplevel \
  --format ascii_only,quote_style=1,comments=false --output bundle.min.js
```

The esbuild step writes 45,923 bytes; the terser step writes 45,562 ASCII characters on a single line.

### Size limit seen on deploy

A body of 48,527 characters (versions 15 and 16) was accepted by the management API but never started: every request, from cron and by hand, returned `503 BOOT_ERROR`. That body was the esbuild output with about 1,000 line breaks inserted for review. The version-18 and version-19 bodies, one line each from the terser step above, start and run at 45,153 and 45,562 characters. The cause was not identified; the limit is somewhere between 45,562 and 48,527 characters. Keep the body as small as the build allows, and if the function outgrows this, split it into two functions or deploy with the Supabase CLI.

### Code fingerprint

Each successful run returns `source_sha256` and `source_sha256_parts`, computed while the function runs from the source text of the request handler and ten core functions. The edge runtime does not run the uploaded file as-is, so these values cannot be reproduced from the bundle. They identify a deployment: the three runs of version 19 returned the same `source_sha256`, `a0c0421915e2a5c7c7c776f18d4bfdcc962206302a15f3f5f06a9edc4559e6f3`. They have not been compared between two different deployments.

## Completed and verified locally / in Supabase

- Supabase migration `application_stage_history_status` was applied to project `vwpmplsebddydgmispcs` (version `20261208214618`) and the live `jobs_status_check` was read back with all tracker stages.
- Node syntax checks and regression tests passed for eligibility, Himalayas normalization/query behavior, source attribution/application-link preservation, source runtime cadence and function entry wiring.
- The frontend source/inline-script match, bundle gzip round-trip, and archive integrity checks passed.

## Still required before Vercel deployment

- Signed-in browser flow and real per-user save/stage persistence were not end-to-end tested; there was no test account/session available.
- The frontend (`index.html`, `app-script.js`) has not been deployed to Vercel.
- Recheck Vercel routing/environment variables and run signed-in smoke tests on a preview before production promotion.

Do not deploy/promote the frontend bundle until those checks pass. Keep the existing project and production domain; do not create a new Vercel project.
