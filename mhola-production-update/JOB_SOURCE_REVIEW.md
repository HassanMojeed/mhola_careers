# Job source review — provider bundle integration

Status: **deployed**. `refresh-job-feed` version 19 is live on project `vwpmplsebddydgmispcs` (deployed 2026-12-09 at 23:56 UTC) and runs on the existing cron (minutes 7, 27 and 47). The branch is pushed to GitHub. `DEPLOYMENT.md` has the build and deploy notes.

## What this change adds

Six provider modules and one reference entry point now sit next to `runtime.js` in `supabase/functions/refresh-job-feed/`:

| File | Purpose |
| --- | --- |
| `http.mjs` | JSON GET with timeout, retry/backoff on network errors, 429 and 5xx; bounded-concurrency helper |
| `normalize.mjs` | One job shape for every provider, HTML-to-text, date parsing, scope hint, dedupe, keyword/age filter |
| `ats.mjs` | Greenhouse, Lever and Ashby board fetchers, URL-to-ATS detection, batch slicing |
| `feeds.mjs` | Arbeitnow, Remotive and Adzuna feed fetchers. The Jobicy, Remote OK and Himalayas copies were removed on 2026-12-09; `runtime.js` fetches those three itself |
| `companies.mjs` | The approved employer boards |
| `collect.mjs` | Runs every enabled source, then filters and dedupes |
| `index.example.ts` | Reference only. Not imported by `index.ts` or `runtime.js`; its `jobs` table does not exist in this project |

`runtime.js` and `app-script.js` were updated to use them. The inline copy of `app-script.js` in `index.html` was regenerated and is byte-identical to the source file.

## Source-by-source review

| Source | Endpoint used | Key | In the refresh run | Attribution / link-back | Notes |
| --- | --- | --- | --- | --- | --- |
| Jobicy | `jobicy.com/api/jobs` (3 tag queries) + `…/jobs/status` | none | Existing fetcher, at most once an hour | "Jobicy" | Rate-limited. Runs only when the last fetch is at least an hour old; a skipped run reports `skipped_due_to_cadence`. There is no second copy in the bundle |
| Remote OK | `remoteok.com/api` | none | Existing fetcher, unchanged | Must link back and mention Remote OK | The fetcher checks the legal notice in the first array item; there is no second copy in the bundle |
| Himalayas | `himalayas.app/jobs/api/search` + per-job detail | none | Existing fetcher, unchanged (24 h cadence) | Apply must use the exact `applicationLink` | The bundle has no Himalayas copy. Himalayas' terms ask that jobs not be passed to third-party job sites |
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
- `providerFeeds()` passes `jobicy: false`, `remoteok: false`, `himalayas: false`, so only the new sources come from the bundle. Those three flags are now redundant, because the bundle no longer carries the feeds, and are kept so the configuration stays explicit. Adzuna is left `undefined` unless both of its secrets exist, because any object would switch it on.
- `toRawJob()` maps a bundle job onto the raw shape `normalizeJob()` and `eligibility.mjs` already use. Every new row therefore goes through the same role classification and Nigeria-eligibility rules as existing rows.
- Fields the ATS boards do not supply (employer URL, eligible countries/regions, timezone requirement, sponsorship, relocation) are left empty rather than inferred.
- Availability is recorded as `source_current` for the new sources: none of them offers a per-job status check.
- A failed feed marks that source `temporarily_unavailable`; a failed board is counted in `board_errors`. Either one puts the run in `partial` and is listed in `provider_failures`.
- Final dedupe now sorts by source priority (ATS first, then Arbeitnow, then Himalayas/Jobicy/Remotive, then Remote OK, then Adzuna) so an employer posting wins over an aggregator copy with the same company, title and date.
- `?batch=<n>` (default: current UTC hour) selects the company slice through `sliceBatch`. With five companies and a batch size of 150, every board is fetched each run.
- New sources run on every invocation. There is no cadence guard for them.

## Jobicy and Remote OK eligibility

Version 14 of the function applied the stricter general rule to every source, which moved Jobicy and Remote OK rows out of the main feed. Versions 18 and 19 use the version-13 rule for those two sources only:

1. Explicitly excludes Nigeria, or a source timezone restriction that excludes Nigeria: rejected.
2. On-site or hybrid in the location field, with no Nigeria, global, relocation or sponsorship evidence: rejected.
3. Worldwide or "anywhere": tier 1, main.
4. Multi-region scope with explicit Nigeria evidence: tier 2, main.
5. Nigeria explicitly included: tier 3, main.
6. Sponsorship or relocation stated: tier 4, main.
7. Multi-region scope without Nigeria evidence: tier 2, main.
8. Remote with a stated geography or timezone restriction: tier 5, main.
9. Remote with no geography evidence at all: tier 5, needs verification.
10. Anything else: rejected.

The other six sources keep the version-14 rule, where tier 5 is always needs verification. The Jobicy status check is still batched at 100 ids, and a rate-limited status check records a retry-after window.

The rule was rebuilt from what version 13 did with its rows, not copied from its source. It reproduces all 31 rows version 13 kept in main, but it is not identical to version 13 (open item 9).

## Database

Migration `20261209202557 expand_job_feed_sources` is already applied to project `vwpmplsebddydgmispcs`. It drops and recreates `job_feed_source_check` with nine allowed values (`jobicy`, `himalayas`, `remotive`, `remoteok`, `arbeitnow`, `greenhouse`, `lever`, `ashby`, `adzuna`). No table or column was added, and the new rows use the existing `job_feed` and `job_feed_candidate_audit` columns.

## Frontend

`app-script.js` (and its inline copy in `index.html`) now has display names and home links for the six new sources, lists them in the administrator source filter, shows per-source counts for every source in the administrator run summary, and uses the display name on saved-job pages. The rule for the non-admin Apply button is unchanged: it appears only when the application URL differs from the listing URL. Greenhouse, Remotive, Arbeitnow and Adzuna rows therefore show Save only, as Jobicy rows do today.

## Verification performed

- `node --check` passes for every `.mjs` and for `runtime.js` and `app-script.js`.
- A mocked integration run (stubbed `Deno`, `fetch` and Supabase REST; no network) passes 28 of 28 checks, on the source tree and on the minified bundle: all nine sources reported; no duplicate Jobicy, Remote OK or Himalayas fetch; five boards requested; Adzuna skipped without secrets and called with them; nine active rows with the expected sources; ATS posting preferred over aggregator copies; rows within the live constraint value sets; board 404 and feed 500 handled as partial; Himalayas cadence and the 401/405 guards unchanged; Jobicy status check batched at 100 ids; retry-after window recorded on a rate-limited status check; the version-13 Jobicy and Remote OK outcomes; Jobicy stats that add up; the hourly Jobicy guard inside and after the hour.
- The 31 version-13 Jobicy and Remote OK rows were reproduced field for field through the current `eligibility.mjs` (31 of 31).
- The deployed bundle (version 19) ran three times, at 23:56:20 and 23:56:40 on 2026-12-09 and from cron at 00:07 on 2026-12-10, all with `success` and no provider failures. The first run fetched Jobicy: 262 fetched, 32 matched, 32 main, 0 needs verification. The other two skipped Jobicy under the hourly guard. In all three runs Remote OK placed 2, Lever 1 and Arbeitnow 1 needs verification; Greenhouse fetched 258 and matched 10; Ashby and Remotive matched 0; Himalayas was skipped by its 24-hour cadence and Adzuna is not configured.

## Open items

1. **Version-13 Jobicy behaviour — restored and deployed.** Version 13 batches the Jobicy status check (100 ids per request) and records a retry-after window when it fails. `runtime.js` does both. The code was rebuilt from the deployed bundle's observable behaviour, not copied from its source. The first live Jobicy fetch under the restored rule (23:56:20) put the six rows version 14 had moved to needs verification back in main: 158715, 166694, 166703, 167731, 168109 and 168135.
2. **Live provider calls.** Seven sources have run live under the deployed bundle without a provider failure: the five boards (Greenhouse, Lever, Ashby), Remotive, Arbeitnow, Remote OK and Jobicy. Himalayas last ran at 22:07 on 2026-12-09, under version 13; it is next due after 22:07 on 2026-12-10 and has not yet run under the new bundle. Adzuna has never run because its secrets are not set.
3. **User-Agent placeholder.** `http.mjs` sends `JobFeedCrawler/1.0 (+https://your-site.example/about)` to every new provider. Replace it with the real site URL.
4. **Timeouts.** `http.mjs` allows 15 s per request with two retries. Large boards (Stripe in particular) may need more.
5. **Remotive volume.** The whole feed is fetched on each run; consider a category or limit if that proves heavy.
6. **Stale rows.** Rows that disappear from a feed are not deactivated; they age out of the 18-hour verification window in the app. Jobicy shows this: it returns at most 100 jobs per tag query, and older jobs drop out of that window. Jobicy 165409 and 165514 are still needs verification from 2026-12-08 21:47, and 165410, 165421 and 165470 are still main from 2026-12-09 between 10:07 and 12:47. Jobicy's status endpoint reported all five as active at 00:00 on 2026-12-10, and none of them is in the three tag feeds any more.
7. **`source_sha256` is a runtime fingerprint, not a file hash.** Version 19 hashes the source text of the request handler and ten core functions while they run, and returns the combined hash as `source_sha256` and the per-function hashes as `source_sha256_parts`. It is no longer null. The edge runtime does not run the uploaded file as-is, so these values cannot be reproduced from the bundle; they identify a deployment and can only be compared with the values from another deployment. All three runs of version 19 returned the same values. The values have not been compared between two different deployments.
8. **Single-file deploy size.** A body of 48,527 characters was stored but never started (503 `BOOT_ERROR`); bodies of 45,153 and 45,562 characters run. See `DEPLOYMENT.md`.
9. **One Jobicy row differs from version 13.** Version 13's last run (22:47) fetched 262 jobs, matched 32, rejected 231 and placed 31 in main. Version 19's first Jobicy run (23:56) fetched 262, matched 32, rejected 230 and placed 32. The feed shows no sign of having changed in between: at 00:00 the three tag feeds still held 262 jobs, including all 32 rows, and none had been published after 21:30. The 31 rows version 13 placed are the same 31 version 19 placed. The extra row is Jobicy 165953, "Threat Detection Analyst (Japanese Speaking Required)" at Fastly, location Singapore, tier 5. Version 13 did not place it; the rebuilt rule does, so main holds one Jobicy row more than version 13 would have. Which condition in version 13 rejected the row cannot be determined, because version 13's code is not available.

## Secrets

No secret value is stored in this repository. The function reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `JOBS_REFRESH_SECRET` from the Edge Function environment, and `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` if they are ever set.
