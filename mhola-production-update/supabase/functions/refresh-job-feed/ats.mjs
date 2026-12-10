// Employer ATS job boards: Greenhouse, Lever, Ashby. Public, read-only, no key.
// None of them filter server-side, so fetch the whole board and filter locally.

import { fetchJson, HttpError, mapLimit } from "./http.mjs";
import { htmlToText, makeJob } from "./normalize.mjs";

const enc = encodeURIComponent;

export async function fetchGreenhouse({ slug, name }) {
  const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${enc(slug)}/jobs?content=true`);
  return (data.jobs ?? []).map((j) =>
    makeJob({
      source: "greenhouse",
      sourceId: `${slug}:${j.id}`,
      title: j.title,
      company: j.company_name || name || slug,
      location: j.location?.name,
      description: htmlToText(j.content),
      url: j.absolute_url,
      postedAt: j.first_published || j.updated_at,
      tags: (j.departments ?? []).map((d) => d.name),
    })
  );
}

export async function fetchLever({ slug, name, region }) {
  const host = region === "eu" ? "api.eu.lever.co" : "api.lever.co";
  const data = await fetchJson(`https://${host}/v0/postings/${enc(slug)}?mode=json`);
  return (Array.isArray(data) ? data : []).map((j) => {
    const cat = j.categories ?? {};
    const wt = String(j.workplaceType || "").toLowerCase();
    const remote = wt === "remote" ? true : wt === "onsite" || wt === "on-site" || wt === "hybrid" ? false : null;
    const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
    const description = [j.descriptionPlain || htmlToText(j.description), lists, j.additionalPlain]
      .filter(Boolean)
      .join("\n\n");
    return makeJob({
      source: "lever",
      sourceId: `${slug}:${j.id}`,
      title: j.text,
      company: name || slug,
      location: cat.allLocations?.length ? cat.allLocations.join("; ") : cat.location,
      remote,
      employmentType: cat.commitment,
      salaryMin: j.salaryRange?.min,
      salaryMax: j.salaryRange?.max,
      salaryCurrency: j.salaryRange?.currency,
      description,
      url: j.hostedUrl,
      applyUrl: j.applyUrl,
      postedAt: j.createdAt,
      tags: [cat.team, cat.department],
    });
  });
}

export async function fetchAshby({ slug, name }) {
  const data = await fetchJson(
    `https://api.ashbyhq.com/posting-api/job-board/${enc(slug)}?includeCompensation=true`,
  );
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const wt = String(j.workplaceType || "").toLowerCase();
      const remote = j.isRemote ?? (wt === "remote" ? true : wt ? false : null);
      const salary = (j.compensation?.summaryComponents ?? []).find((c) => c.compensationType === "Salary");
      return makeJob({
        source: "ashby",
        sourceId: `${slug}:${j.id}`,
        title: j.title,
        company: name || slug,
        location: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)]
          .filter(Boolean)
          .join("; "),
        remote,
        employmentType: j.employmentType,
        salaryMin: salary?.minValue,
        salaryMax: salary?.maxValue,
        salaryCurrency: salary?.currencyCode,
        salaryText: j.compensation?.compensationTierSummary,
        description: j.descriptionPlain || htmlToText(j.descriptionHtml),
        url: j.jobUrl,
        applyUrl: j.applyUrl,
        postedAt: j.publishedAt,
        tags: [j.department, j.team],
      });
    });
}

const FETCHERS = { greenhouse: fetchGreenhouse, lever: fetchLever, ashby: fetchAshby };

/**
 * Turn a careers URL into { ats, slug, region? }, or null if it's not one of
 * the three. Handy for building your company list from pasted links.
 */
export function detectAts(url) {
  const s = String(url);
  let m;
  if ((m = s.match(/boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/i))) return { ats: "greenhouse", slug: m[1] };
  if ((m = s.match(/(?:job-)?boards\.greenhouse\.io\/embed\/job_board\?for=([\w-]+)/i))) return { ats: "greenhouse", slug: m[1] };
  if ((m = s.match(/(?:job-)?boards\.greenhouse\.io\/([\w-]+)/i))) return { ats: "greenhouse", slug: m[1] };
  if ((m = s.match(/jobs\.(eu\.)?lever\.co\/([\w.-]+)/i))) return { ats: "lever", slug: m[2], ...(m[1] ? { region: "eu" } : {}) };
  if ((m = s.match(/jobs\.ashbyhq\.com\/([^/?#]+)/i))) return { ats: "ashby", slug: decodeURIComponent(m[1]) };
  return null;
}

/** Fetch one company: { ats: "greenhouse"|"lever"|"ashby", slug, name?, region? }. */
export function fetchCompany(company) {
  const fn = FETCHERS[company.ats];
  if (!fn) throw new Error(`Unknown ATS "${company.ats}" for ${company.slug}`);
  return fn(company);
}

/**
 * Fetch many companies with limited concurrency. A bad slug (404) or a
 * timeout is recorded in `errors` and never stops the run.
 */
export async function fetchCompanies(companies, { concurrency = 8 } = {}) {
  const results = await mapLimit(companies, concurrency, fetchCompany);
  const jobs = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.ok) jobs.push(...r.value);
    else {
      const c = companies[i];
      errors.push({
        source: c.ats,
        company: c.slug,
        status: r.error instanceof HttpError ? r.error.status : null,
        message: r.error instanceof HttpError && r.error.status === 404 ? "board not found (check slug)" : String(r.error?.message || r.error),
      });
    }
  });
  return { jobs, errors };
}

/** Take batch `index` of `size` from a list, wrapping around. Use it to spread a long company list over several runs. */
export function sliceBatch(list, index, size) {
  if (!list.length) return [];
  const start = (index * size) % list.length;
  const out = list.slice(start, start + size);
  return out.length < size && list.length > size ? out.concat(list.slice(0, size - out.length)) : out;
}

