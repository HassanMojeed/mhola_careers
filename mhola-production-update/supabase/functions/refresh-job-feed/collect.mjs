// One call that runs every enabled source, then filters and dedupes.

import { fetchCompanies } from "./ats.mjs";
import {
  fetchAdzuna,
  fetchArbeitnow,
  fetchHimalayas,
  fetchJobicy,
  fetchRemoteOk,
  fetchRemotive,
} from "./feeds.mjs";
import { dedupe, filterJobs } from "./normalize.mjs";

const FEEDS = {
  arbeitnow: { fn: fetchArbeitnow, on: true },
  jobicy: { fn: fetchJobicy, on: true },
  remotive: { fn: fetchRemotive, on: true },
  remoteok: { fn: fetchRemoteOk, on: true },
  adzuna: { fn: fetchAdzuna, on: () => !!globalThis.Deno?.env.get("ADZUNA_APP_ID") },
  himalayas: { fn: fetchHimalayas, on: false }, // see the note in feeds.mjs
};

/**
 * @param {object} opts
 * @param {Array}  opts.companies   ATS boards to fetch (see companies.mjs)
 * @param {object} opts.feeds       per-feed options, or false to turn one off,
 *                                  e.g. { jobicy: { geo: "emea" }, remoteok: false, himalayas: {} }
 * @param {string[]} opts.keywords  keep jobs whose title/tags contain any of these ([] = keep all)
 * @param {number} opts.maxAgeDays  drop older postings (undated ones are kept)
 * @param {boolean} opts.remoteOnly drop jobs known to be onsite/hybrid
 * @param {number} opts.concurrency parallel ATS requests
 * @returns {Promise<{ jobs, errors, stats }>}
 */
export async function collectJobs({
  companies = [],
  feeds = {},
  keywords = [],
  maxAgeDays = 30,
  remoteOnly = false,
  concurrency = 8,
} = {}) {
  const started = Date.now();
  const tasks = [];

  if (companies.length) {
    tasks.push({ name: "ats", run: () => fetchCompanies(companies, { concurrency }) });
  }

  for (const [name, { fn, on }] of Object.entries(FEEDS)) {
    const opt = feeds[name];
    const enabled = opt === false ? false : opt !== undefined ? true : typeof on === "function" ? on() : on;
    if (enabled) {
      tasks.push({ name, run: async () => ({ jobs: await fn(typeof opt === "object" ? opt : {}), errors: [] }) });
    }
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.run()));

  const all = [];
  const errors = [];
  const stats = { fetched: {}, kept: 0, durationMs: 0 };
  settled.forEach((r, i) => {
    const name = tasks[i].name;
    if (r.status === "fulfilled") {
      all.push(...r.value.jobs);
      errors.push(...r.value.errors);
    } else {
      errors.push({ source: name, message: String(r.reason?.message || r.reason) });
    }
  });
  for (const j of all) stats.fetched[j.source] = (stats.fetched[j.source] || 0) + 1;

  const jobs = dedupe(filterJobs(all, { keywords, maxAgeDays, remoteOnly }));
  stats.kept = jobs.length;
  stats.durationMs = Date.now() - started;
  return { jobs, errors, stats };
}

