# Job source review — provider bundle integration

Status: **local only**. The `refresh-job-feed` Edge Function has not been redeployed (production is still version 13), no live provider API has been called, and nothing has been pushed to GitHub.

## What this change adds

Six provider modules and one reference entry point now sit next to `runtime.js` in `supabase/functions/refresh-job-feed/`:

| File | Purpose |
| --- | --- |
| `http.mjs` | JSON GET with timeout, retry/backoff on network errors, 429 and 5xx; bounded-concurrency helper |
| `normalize.mjs` | One job shape for every provider, HTML-to-text, date parsing, scope hint, dedupe, keyword/age filter |
| `ats.mjs` | Greenhouse, Lever and Ashby board fetchers, URL-to-ATS detection, batch slicing |
| `feeds.mjs` | Arbeitnow, Jobicy, Remotive, Remote OK, Adzuna and Himalayas feed fetchers |
| `companies.mjs` | The approved employer boards |
| `collect.mjs` | Runs every enabled source, then filters and dedupes |
| `index.example.ts` | Reference only. Not imported by `index.ts` or `runtime.js`; its `jobs` table does not exist in this project |

`runtime.js` and `app-script.js` were updated to use them. The inline copy of `app-script.js` in `index.html` was regenerated and is byte-identical to the source file.

## Source-by-source review

| Source | Endpoint used | Key | In the refresh run | Attribution / link-back | Notes |
| --- | --- | --- | --- | --- | --- |
| Jobicy | `jobicy.com/api/jobs` (3 tag queries) + `…/jobs/status` | none | Existing fetcher, unchanged | "Jobicy" | Rate-limited. The bundle's v2 copy stays off so the feed is not fetched twice |
| Remote OK | `remoteok.com/api` | none | Existing fetcher, unchanged | Must link back and mention Remote OK | The existing fetcher checks the legal notice in the first array item; the bundle's copy stays off |
| Himalayas | `himalayas.app/jobs/api/search` + per-job detail | none | Existing fetcher, unchanged (24 h cadence) | Apply must use the exact `applicationLink` | `collect.mjs` ships its Himalayas copy disabled, and `runtime.js` does not enable it. The bundle notes that Himalayas' terms ask that jobs not be passed to third-party job sites |
| Greenhouse | `boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true` | none | On — GitLab, Stripe | none stated | Public read-only board; the employer posting is the canonical link |
| Lever | `api.lever.co/v0/postings/<slug>?mode=json` | none | On — Palantir | none stated | Supplies a separate apply URL, so rows count as direct application |
| Ashby | `api.ashbyhq.com/posting-api/job-board/<slug>?includeCompensation=true` | none | On — PostHog, Linear | none stated | Compensation is included when the board publishes it |
| Remotive | `remotive.com/api/remote-jobs` | none | On — full feed | Link back to the Remotive URL with credit | Feed is delayed about 24 h |
| Arbeitnow | `arbeitnow.com/api/job-board-api`, pages 1–3 | none | On | "Arbeitnow" | Europe by default |
| Adzuna | `api.adzuna.com/v1/api/jobs/<country>/search/<page>` | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | **Off** until both secrets exist | "Adzuna" | Free tier is about 1,000 calls per month; broad, mostly non-remote coverage. Neither secret is set on the project |

## Approved ATS companies

| ATS | Slug | Company | Board |
| --- | --- | --- | --- |
| Greenhouse | `gitlab` | GitLab | https://job-boards.greenhouse.io/gitlab |
| Greenhouse | `stripe` | Stripe | https://job-boards.greenhouse.io/stripe |
| Ashby | `posthog` | PostHog | https://jobs.ashbyhq.com/posthog |
| Ashby | `linear` | Linear | https://jobs.ashbyhq.com/linear |
| Lever | `palantir` | Palantir | https://jobs.lever.co/palantir |

A wrong or retired slug is reported as a board error for that company and does not stop the run.

## How the bundle is wired into `runtime.js`

- New sources: `greenhouse`, `lever`, `ashby`, `arbeitnow`, `remotive`, `adzuna`. They run alongside the three existing fetchers in the same `Promise.allSettled`.
- `providerFeeds()` passes `jobicy: false`, `remoteok: false`, `himalayas: false`, so only the new sources come from the bundle. Adzuna is left `undefined` unless both of its secrets exist, because any object would switch it on.
- `toRawJob()` maps a bundle job onto the raw shape `normalizeJob()` and `eligibility.mjs` already use. Every new row therefore goes through the same role classification and Nigeria-eligibility rules as existing rows.
- Fields the ATS boards do not supply (employer URL, eligible countries/regions, timezone requirement, sponsorship, relocation) are left empty rather than inferred.
- Availability is recorded as `source_current` for the new sources: none of them offers a per-job status check.
- A failed feed marks that source `temporarily_unavailable`; a failed board is counted in `board_errors`. Either one puts the run in `partial` and is listed in `provider_failures`.
- Final dedupe now sorts by source priority (ATS first, then Arbeitnow, then Himalayas/Jobicy/Remotive, then Remote OK, then Adzuna) so an employer posting wins over an aggregator copy with the same company, title and date.
- `?batch=<n>` (default: current UTC hour) selects the company slice through `sliceBatch`. With five companies and a batch size of 150, every board is fetched each run.
- New sources run on every invocation. There is no cadence guard for them.

## Database

Migration `20261209202557 expand_job_feed_sources` is already applied to project `vwpmplsebddydgmispcs`. It drops and recreates `job_feed_source_check` with nine allowed values (`jobicy`, `himalayas`, `remotive`, `remoteok`, `arbeitnow`, `greenhouse`, `lever`, `ashby`, `adzuna`). No table or column was added, and the new rows use the existing `job_feed` and `job_feed_candidate_audit` columns.

## Frontend

`app-script.js` (and its inline copy in `index.html`) now has display names and home links for the six new sources, lists them in the administrator source filter, shows per-source counts for every source in the administrator run summary, and uses the display name on saved-job pages. The rule for the non-admin Apply button is unchanged: it appears only when the application URL differs from the listing URL. Greenhouse, Remotive, Arbeitnow and Adzuna rows therefore show Save only, as Jobicy rows do today.

## Verification performed

- `node --check` passes for every `.mjs` and for `runtime.js` and `app-script.js`.
- A mocked integration run (stubbed `Deno`, `fetch` and Supabase REST; no network) passed 22 of 22 checks: all nine sources reported; bundle duplicates confirmed off; five boards requested; Adzuna skipped without secrets and called with them; nine active rows with the expected sources; ATS posting preferred over aggregator copies; rows within the live constraint value sets; board 404 and feed 500 handled as partial; existing Himalayas cadence and the 401/405 guards unchanged; Jobicy status check batched at 100 ids; retry-after window recorded on a rate-limited status check.

## Open items before deploying the Edge Function

1. **Version-13 Jobicy behaviour — restored.** Deployed version 13 batches the Jobicy status check (100 ids per request) and records a retry-after window when it fails. The `runtime.js` on this branch now does both, so the deploy does not lose them. The code was rebuilt from the deployed bundle's observable behaviour, not copied from its source.
2. **No live provider call has been made.** The five board slugs, the Remotive payload size and the Arbeitnow pagination have not been checked against the real APIs.
3. **User-Agent placeholder.** `http.mjs` sends `JobFeedCrawler/1.0 (+https://your-site.example/about)` to every new provider. Replace it with the real site URL before going live.
4. **Timeouts.** `http.mjs` allows 15 s per request with two retries. Large boards (Stripe in particular) may need more.
5. **Remotive volume.** The whole feed is fetched on each run; consider a category or limit if that proves heavy.
6. **Stale rows.** New-source rows that disappear from a feed are not deactivated; they age out of the 18-hour verification window in the app.

## Secrets

No secret value is stored in this repository. The function reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `JOBS_REFRESH_SECRET` from the Edge Function environment, and `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` if they are ever set.
