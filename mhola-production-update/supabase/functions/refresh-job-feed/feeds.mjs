// Public job feeds. Each returns normalized jobs and sets `attribution`;
// show "via <attribution>" and link to job.url on your site, as these feeds require.

import { fetchJson } from "./http.mjs";
import { htmlToText, makeJob } from "./normalize.mjs";

const env = (k) => globalThis.Deno?.env.get(k);

/** Arbeitnow: Europe (default) or UK. No key. Paginated. */
export async function fetchArbeitnow({ maxPages = 3, region = "eu" } = {}) {
  const base = region === "uk"
    ? "https://www.arbeitnow.co.uk/api/job-board-api"
    : "https://www.arbeitnow.com/api/job-board-api";
  const jobs = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await fetchJson(`${base}?page=${page}`);
    const rows = data.data ?? [];
    for (const j of rows) {
      jobs.push(makeJob({
        source: "arbeitnow",
        sourceId: j.slug,
        title: j.title,
        company: j.company_name,
        location: j.location,
        remote: typeof j.remote === "boolean" ? j.remote : null,
        employmentType: (j.job_types ?? []).join(", "),
        description: htmlToText(j.description),
        url: j.url,
        postedAt: j.created_at,
        tags: j.tags,
        attribution: "Arbeitnow",
      }));
    }
    if (!rows.length || !data.links?.next) break;
  }
  return jobs;
}

// Jobicy, Remote OK and Himalayas are not collected here: runtime.js fetches
// those three itself (status batching, hourly Jobicy guard, availability checks).

/** Remotive: remote jobs. No key. Small feed, delayed 24h; link back to Remotive. */
export async function fetchRemotive({ search, category, limit } = {}) {
  const u = new URL("https://remotive.com/api/remote-jobs");
  if (search) u.searchParams.set("search", search);
  if (category) u.searchParams.set("category", category);
  if (limit) u.searchParams.set("limit", String(limit));
  const data = await fetchJson(u);
  return (data.jobs ?? []).map((j) => makeJob({
    source: "remotive",
    sourceId: j.id,
    title: j.title,
    company: j.company_name,
    location: j.candidate_required_location,
    remote: true,
    employmentType: j.job_type,
    salaryText: j.salary,
    description: htmlToText(j.description),
    url: j.url,
    postedAt: j.publication_date,
    tags: [j.category, ...(j.tags ?? [])],
    attribution: "Remotive",
  }));
}

/**
 * Adzuna: broad (non-remote) coverage in ~16 countries. Free key from
 * developer.adzuna.com; set ADZUNA_APP_ID and ADZUNA_APP_KEY as function secrets.
 * Free tier is about 1,000 calls/month, so every (country x page) is one call.
 */
export async function fetchAdzuna({
  countries = ["gb"],
  what,
  whatOr,
  maxDaysOld = 30,
  pages = 1,
  resultsPerPage = 50,
  appId = env("ADZUNA_APP_ID"),
  appKey = env("ADZUNA_APP_KEY"),
} = {}) {
  if (!appId || !appKey) throw new Error("ADZUNA_APP_ID / ADZUNA_APP_KEY not set");
  const jobs = [];
  for (const country of countries) {
    for (let page = 1; page <= pages; page++) {
      const u = new URL(`https://api.adzuna.com/v1/api/jobs/${country}/search/${page}`);
      u.searchParams.set("app_id", appId);
      u.searchParams.set("app_key", appKey);
      u.searchParams.set("results_per_page", String(resultsPerPage));
      u.searchParams.set("max_days_old", String(maxDaysOld));
      u.searchParams.set("content-type", "application/json");
      if (what) u.searchParams.set("what", what);
      if (whatOr) u.searchParams.set("what_or", whatOr);
      const data = await fetchJson(u);
      const rows = data.results ?? [];
      for (const j of rows) {
        const predicted = String(j.salary_is_predicted) === "1";
        jobs.push(makeJob({
          source: "adzuna",
          sourceId: `${country}:${j.id}`,
          title: htmlToText(j.title),
          company: j.company?.display_name,
          location: j.location?.display_name,
          employmentType: [j.contract_time, j.contract_type].filter(Boolean).join(", "),
          salaryMin: predicted ? null : j.salary_min,
          salaryMax: predicted ? null : j.salary_max,
          description: htmlToText(j.description), // Adzuna gives a snippet, not the full text
          url: j.redirect_url,
          postedAt: j.created,
          tags: [j.category?.label],
          attribution: "Adzuna",
        }));
      }
      if (rows.length < resultsPerPage) break;
    }
  }
  return jobs;
}

