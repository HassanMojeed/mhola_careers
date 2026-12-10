// One job shape for every provider, plus text cleanup, filtering and dedupe.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s = "") {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML (or entity-escaped HTML, as Greenhouse sends) to readable plain text. */
export function htmlToText(html = "") {
  if (!html) return "";
  const decoded = decodeEntities(html);
  return decodeEntities(
    decoded
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<(br|\/p|\/li|\/h[1-6]|\/div|\/ul|\/ol)\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Accepts ISO strings, unix seconds or unix milliseconds. */
export function toIso(v) {
  if (v == null || v === "") return null;
  let d;
  if (typeof v === "number" || /^\d+$/.test(String(v))) {
    const n = Number(v);
    d = new Date(n < 1e12 ? n * 1000 : n);
  } else {
    d = new Date(v);
  }
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const clean = (s) => (s == null ? "" : String(s).replace(/\s+/g, " ").trim());
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const WORLDWIDE = /\b(worldwide|anywhere|global(ly)?|international|all countries|world ?wide)\b/i;
const AFRICA = /\b(africa|emea|nigeria|lagos)\b/i;

/**
 * Rough geographic scope from the location text. It's a hint for sorting and
 * badges, not a guarantee: postings often state restrictions only in the body.
 * Returns: worldwide | includes_africa | restricted | onsite | unknown
 */
export function remoteScope(location, remote) {
  if (remote === false) return "onsite";
  const t = location || "";
  if (WORLDWIDE.test(t)) return "worldwide";
  if (AFRICA.test(t)) return "includes_africa";
  if (remote === true && t && !/^\s*remote\s*$/i.test(t)) return "restricted";
  return "unknown";
}

/** Build a normalized job record. */
export function makeJob(f) {
  const location = clean(f.location);
  let remote = f.remote ?? null;
  if (remote === null && /\bremote\b/i.test(location)) remote = true;
  const title = clean(f.title);
  const company = clean(f.company);
  return {
    id: `${f.source}:${f.sourceId}`,
    source: f.source,
    sourceId: String(f.sourceId),
    title,
    company,
    location,
    remote,
    remoteScope: remoteScope(location, remote),
    employmentType: clean(f.employmentType) || null,
    salaryMin: num(f.salaryMin),
    salaryMax: num(f.salaryMax),
    salaryCurrency: f.salaryCurrency || null,
    salaryText: clean(f.salaryText) || null,
    description: (f.description || "").slice(0, 20000),
    url: f.url || null,
    applyUrl: f.applyUrl || f.url || null,
    postedAt: toIso(f.postedAt),
    tags: [...new Set((f.tags || []).filter(Boolean).map((t) => clean(t)))],
    attribution: f.attribution || null, // show "via X" + link back where the feed requires it
    dedupeKey: `${normKey(company)}|${normKey(title)}`,
    fetchedAt: new Date().toISOString(),
  };
}

function normKey(s) {
  return String(s)
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|gmbh|corp|co)\b\.?/g, "")
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Employer ATS links beat aggregator copies of the same job.
const SOURCE_PRIORITY = {
  greenhouse: 1, lever: 1, ashby: 1,
  arbeitnow: 2, himalayas: 3, jobicy: 3, remotive: 3, remoteok: 4, adzuna: 5,
};

/** Keep one record per company+title, preferring the highest-priority source. */
export function dedupe(jobs) {
  const best = new Map();
  for (const job of jobs) {
    const prev = best.get(job.dedupeKey);
    if (!prev) {
      best.set(job.dedupeKey, job);
      continue;
    }
    const a = SOURCE_PRIORITY[job.source] ?? 9;
    const b = SOURCE_PRIORITY[prev.source] ?? 9;
    if (a < b || (a === b && (job.postedAt || "") > (prev.postedAt || ""))) {
      best.set(job.dedupeKey, { ...job, alsoOn: [...(prev.alsoOn || []), prev.source] });
    } else {
      prev.alsoOn = [...(prev.alsoOn || []), job.source];
    }
  }
  return [...best.values()];
}

/**
 * keywords: match any (case-insensitive) in title or tags. Empty = keep all.
 * maxAgeDays: drop jobs older than this; jobs with no date are kept.
 * remoteOnly: drop jobs known to be onsite/hybrid.
 */
export function filterJobs(jobs, { keywords = [], maxAgeDays = null, remoteOnly = false } = {}) {
  const kws = keywords.map((k) => k.toLowerCase()).filter(Boolean);
  const cutoff = maxAgeDays ? Date.now() - maxAgeDays * 86400000 : null;
  return jobs.filter((j) => {
    if (!j.title || !j.url) return false;
    if (remoteOnly && j.remote === false) return false;
    if (cutoff && j.postedAt && Date.parse(j.postedAt) < cutoff) return false;
    if (kws.length) {
      const hay = `${j.title} ${j.tags.join(" ")}`.toLowerCase();
      if (!kws.some((k) => hay.includes(k))) return false;
    }
    return true;
  });
}

