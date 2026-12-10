// Seed list of employer job boards. Grow this list over time: it's where most
// of your volume will come from. Find the ATS and slug from a company's
// careers URL, or paste the URL into detectAts() from ./ats.mjs.
//
//   boards.greenhouse.io/<slug>  or  job-boards.greenhouse.io/<slug>  -> greenhouse
//   jobs.lever.co/<slug>         (jobs.eu.lever.co -> region: "eu")  -> lever
//   jobs.ashbyhq.com/<slug>                                          -> ashby
//
// These few are examples. A wrong or retired slug just shows up in `errors`
// as "board not found" and the run continues.

export const COMPANIES = [
  { ats: "greenhouse", slug: "gitlab", name: "GitLab" },
  { ats: "greenhouse", slug: "stripe", name: "Stripe" },
  { ats: "ashby", slug: "posthog", name: "PostHog" },
  { ats: "ashby", slug: "linear", name: "Linear" },
  { ats: "lever", slug: "palantir", name: "Palantir" },
];

