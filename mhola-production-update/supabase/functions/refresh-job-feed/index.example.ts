// Example Supabase Edge Function entry point. Merge into your own index.ts / runtime.js.
// Put the .mjs files next to this file (or in ../_shared/job-providers/ and fix the imports).
//
// Secrets (optional): supabase secrets set ADZUNA_APP_ID=... ADZUNA_APP_KEY=...
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { collectJobs } from "./collect.mjs";
import { sliceBatch } from "./ats.mjs";
import { COMPANIES } from "./companies.mjs";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// Edge Functions have a wall-clock limit, so with a long company list fetch a
// slice per run (e.g. 150 boards) and rotate through it on an hourly cron.
const BATCH_SIZE = 150;

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const batch = Number(url.searchParams.get("batch") ?? new Date().getUTCHours());

  const { jobs, errors, stats } = await collectJobs({
    companies: sliceBatch(COMPANIES, batch, BATCH_SIZE),
    feeds: {
      remotive: { category: "data" },
      arbeitnow: { maxPages: 3 },
      // adzuna: { countries: ["gb", "us", "ca"], what: "data analyst" },
    },
    keywords: [], // e.g. ["analyst", "power bi", "sql", "business intelligence"]
    maxAgeDays: 30,
  });

  // Upsert in chunks. `id` must be the primary key of the jobs table.
  const rows = jobs.map(({ alsoOn, ...j }) => ({ ...j, also_on: alsoOn ?? null }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from("jobs").upsert(rows.slice(i, i + 500), { onConflict: "id" });
    if (error) errors.push({ source: "db", message: error.message });
  }

  return Response.json({ batch, stats, errors: errors.slice(0, 50) });
});

/* Matching table (camelCase columns, quoted). Rename to snake_case if you prefer
   and map the fields above.

create table public.jobs (
  "id" text primary key,
  "source" text not null,
  "sourceId" text not null,
  "title" text not null,
  "company" text,
  "location" text,
  "remote" boolean,
  "remoteScope" text,
  "employmentType" text,
  "salaryMin" numeric,
  "salaryMax" numeric,
  "salaryCurrency" text,
  "salaryText" text,
  "description" text,
  "url" text,
  "applyUrl" text,
  "postedAt" timestamptz,
  "tags" text[],
  "attribution" text,
  "dedupeKey" text,
  "fetchedAt" timestamptz,
  "also_on" text[]
);
create index on public.jobs ("dedupeKey");
create index on public.jobs ("postedAt" desc);
*/

