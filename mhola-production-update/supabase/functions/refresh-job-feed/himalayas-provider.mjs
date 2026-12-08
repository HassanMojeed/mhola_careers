const HIMALAYAS_ROOT = 'https://himalayas.app';
const GLOBAL_OFFSETS = [-11,-10,-9,-9.5,-8,-7,-6,-5,-4,-3.5,-3,-2,-1,0,1,2,3,3.5,4,4.5,5,5.5,5.75,6,6.5,7,8,8.75,9,9.5,10,10.5,11,12,12.75,13,14];
const AFRICA_COUNTRIES = ['DZ','AO','BJ','BW','BF','BI','CV','CM','CF','TD','KM','CG','CD','CI','DJ','EG','GQ','ER','SZ','ET','GA','GM','GH','GN','GW','KE','LS','LR','LY','MG','MW','ML','MR','MU','MA','MZ','NA','NE','NG','RW','ST','SN','SC','SL','SO','ZA','SS','SD','TZ','TG','TN','UG','ZM','ZW'];

export function safeHttps(raw) {
  try { const u = new URL(String(raw || '')); return u.protocol === 'https:' && !u.username && !u.password; }
  catch { return false; }
}
export function normalizeHimalayasJob(job) {
  if (!job || typeof job !== 'object') return null;
  const sourceUrl = typeof job.guid === 'string' ? job.guid : '';
  const applicationLink = typeof job.applicationLink === 'string' ? job.applicationLink : '';
  if (!safeHttps(sourceUrl) || !safeHttps(applicationLink)) return null;
  const locations = Array.isArray(job.locationRestrictions) ? job.locationRestrictions.map(String) : null;
  const zones = Array.isArray(job.timezoneRestrictions) ? job.timezoneRestrictions.map(Number).filter(Number.isFinite) : null;
  const includesNigeria = !!locations?.some(x => /^(?:NG|Nigeria)$/i.test(x.trim()));
  const countryOpen = locations !== null && (locations.length === 0 || includesNigeria);
  const timezoneOpen = zones !== null && (zones.length === 0 || zones.some(x => Math.abs(x - 1) < 0.01));
  const nigeriaEligible = countryOpen && timezoneOpen;
  const timezoneRestrictedFromNigeria = zones !== null && zones.length > 0 && !zones.some(x => Math.abs(x - 1) < 0.01);
  const worldwide = locations?.length === 0 && (zones?.length === 0 || (zones !== null && GLOBAL_OFFSETS.every(x => zones.some(y => Math.abs(x - y) < 0.01))));
  let location = 'Remote · country eligibility not stated';
  if (locations?.length === 0 && timezoneRestrictedFromNigeria) location = 'Remote · timezone-restricted; Nigeria UTC+1 not included';
  else if (locations?.length === 0 && worldwide) location = 'Worldwide remote · no country or timezone restrictions';
  else if (locations?.length === 0 && nigeriaEligible) location = 'Remote · no country restrictions; Nigeria timezone included';
  else if (locations?.length && includesNigeria) location = locations.length <= 5 ? `Remote · eligible in ${locations.join(', ')}` : `Remote · eligible in Nigeria and ${locations.length - 1} other countries`;
  else if (locations?.length) location = 'Remote · country-restricted; Nigeria is not listed';
  else if (zones?.length) location = 'Remote · timezone restrictions supplied; country eligibility not confirmed';
  return {
    source: 'himalayas', source_id: sourceUrl, source_url: sourceUrl,
    // Himalayas' API terms require this exact applicationLink for every Apply action.
    application_url: applicationLink,
    applicationLink, title: String(job.title || '').trim(), company: String(job.companyName || '').trim(),
    description: String(job.description || job.excerpt || ''), excerpt: String(job.excerpt || ''),
    published_at: job.pubDate ?? null, expires_at: job.expiryDate ?? null,
    location, remote: true, worldwide: worldwide === true,
    eligible_countries: locations || [], eligible_regions: [],
    timezoneRestrictions: zones, himalayasNigeriaEligible: nigeriaEligible,
    himalayasTimezoneRestricted: timezoneRestrictedFromNigeria,
    employment_type: String(job.employmentType || ''), salary_min: Number(job.minSalary) || null,
    salary_max: Number(job.maxSalary) || null, salary_currency: String(job.currency || ''),
    salary_period: String(job.salaryPeriod || ''), company_slug: String(job.companySlug || ''),
    source_attribution: 'Himalayas',
    himalayas_job_path: new URL(sourceUrl).pathname
  };
}
export function buildHimalayasQueries() {
  // The API documents that a country filter also includes worldwide roles open to that country.
  // This returns global and Africa-origin remote jobs that can be considered for a Nigeria-based seeker.
  return ['virtual assistant','data analyst','business intelligence','power bi','reporting analyst','analytics']
    .map(q => ({ q, country: 'NG', sort: 'recent' }));
}
export { AFRICA_COUNTRIES, HIMALAYAS_ROOT };
