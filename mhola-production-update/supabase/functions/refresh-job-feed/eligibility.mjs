export const MAX_PUBLICATION_AGE_DAYS = 30;
export const VERIFIED_FRESHNESS_HOURS = 18;
const DAY = 86_400_000;
const ANALYTICS_TITLE = [
  /\bdata\s+analyst\b/i, /\b(?:power\s*bi|pbi)\s+(?:developer|consultant|analyst|specialist|engineer)\b/i,
  /\b(?:bi|business\s+intelligence)\s+(?:analyst|developer|engineer|specialist)\b/i,
  /\b(?:reporting|commercial|operations|revenue|customer\s+insights?|marketing|product|financial|sales|pricing|risk|fraud)\s+analyst\b/i,
  /\banalytics?\s+(?:specialist|consultant|engineer|developer|analyst)\b/i,
  /\b(?:dashboard|data\s+visuali[sz]ation)\s+(?:developer|specialist|analyst|engineer)\b/i,
  /\b(?:decision\s+science|insights)\s+analyst\b/i,
];
const ANALYTICS_DUTIES = [
  /\b(?:analyse|analyze|interpret|model|visuali[sz]e|report on|derive insights from)\b/i,
  /\b(?:dashboards?|reports?|business intelligence|key performance indicators?|\bKPIs?\b|metrics|data pipelines?|SQL|Power\s*BI|Tableau|Looker|Excel|forecasting|experimentation|A\s*\/\s*B tests?|customer insights?|revenue analytics?|operational analytics?)\b/i,
];
const VA_TITLE = /\b(?:virtual assistant|executive assistant|remote administrative assistant)\b/i;
const ADMIN_DUTIES = /\b(?:calendar management|inbox management|travel bookings?|scheduling|administrative support|data entry|document preparation|office administration)\b/i;
const AFRICA_COUNTRIES = /\b(?:nigeria|ghana|kenya|south africa|egypt|ethiopia|uganda|tanzania|rwanda|senegal|morocco|tunisia|cameroon|ivory coast|cote d['’]?ivoire|africa)\b/i;
const TARGET_CATEGORIES = [
  'virtual_assistant','data_analyst','power_bi_developer','power_bi_consultant','business_intelligence_analyst',
  'business_intelligence_developer','bi_developer','reporting_analyst','commercial_analyst','operations_analyst',
  'revenue_analyst','customer_insights_analyst','data_reporting_analyst','analytics_specialist','dashboard_developer'
];

export function asDate(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' || /^\d{9,13}$/.test(String(value))) {
    const n = Number(value); const d = new Date(n < 1e11 ? n * 1000 : n); return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(value); return Number.isNaN(d.getTime()) ? null : d;
}
export function stripHtml(raw) {
  return String(raw || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
    .replace(/<br\s*\/?\s*>|<\/(p|div|li|h[1-6]|tr|section)>/gi,'\n').replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&quot;|&#34;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/[\t\r ]+/g,' ').replace(/ *\n */g,'\n').trim().slice(0,30000);
}
export function safeHttpsUrl(raw) {
  try { const u = new URL(String(raw || '')); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null; }
  catch { return null; }
}
const ZONE_OFFSETS = {UTC:0,GMT:0,WAT:1,CET:1,CEST:2,EET:2,EST:-5,EDT:-4,CST:-6,CDT:-5,MST:-7,MDT:-6,PST:-8,PDT:-7};
export function assessNigeriaWorkOverlap(raw={}) {
  const restrictions=Array.isArray(raw.timezoneRestrictions)?raw.timezoneRestrictions.map(Number):null;
  const candidateTimezoneSupport=restrictions===null?'not specified':restrictions.length===0?'no candidate timezone restriction':restrictions.some(n=>Math.abs(n-1)<0.01)?'Nigeria UTC+1 listed (timezone only; not eligibility proof)':'Nigeria UTC+1 not listed (assess geography separately)';
  const text=String(raw.work_timezone||raw.schedule_timezone||raw.job_timezone||'');
  const context=`${text} ${raw.description||''}`;
  const hasScheduleContext=!!text || /\b(?:working hours|business hours|core hours|time overlap|overlap hours|must overlap|workday schedule)\b/i.test(String(raw.description||''));
  let offsets=[];
  for(const match of context.matchAll(/\bUTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?\b/gi))if(hasScheduleContext)offsets.push((match[1]==='-'?-1:1)*(Number(match[2])+Number(match[3]||0)/60));
  if(!offsets.length&&hasScheduleContext){const tokens=context.match(/\b(?:EST|EDT|CST|CDT|MST|MDT|PST|PDT|WAT|CET|CEST|EET|UTC|GMT)\b/gi)||[];offsets=tokens.map(t=>ZONE_OFFSETS[t.toUpperCase()]).filter(Number.isFinite);}
  if(!offsets.length)return {timezoneOverlap:'not_assessable_from_source',timezoneOverlapHours:null,candidateTimezoneSupport};
  const overlaps=offsets.map(offset=>Math.round(Math.max(0,8-Math.abs(1-offset))*2)/2),hours=Math.max(...overlaps);
  const threshold=Number(context.match(/(\d+(?:\.\d+)?)\s*hours?\s*(?:of\s+)?overlap/i)?.[1]||4);
  const fit=hours>=threshold?'reasonable_overlap':hours>0?'limited_overlap':'little_or_no_overlap';
  return {timezoneOverlap:fit,timezoneOverlapHours:hours,candidateTimezoneSupport};
}
export function availabilityOutcome({ providerRequestSucceeded, status, previouslyVisible = false }) {
  if (!providerRequestSucceeded) return { action:'preserve', verificationStatus:'temporarily_unavailable', previouslyVisible };
  if (status === 'active') return { action:'keep', verificationStatus:'confirmed_active' };
  if (status === 'closed') return { action:'deactivate', verificationStatus:'closed' };
  return { action:'deactivate', verificationStatus:'failed_verification' };
}
function roleMatch(title, description) {
  const text = `${title}\n${description}`;
  if (VA_TITLE.test(title)) return { category:'virtual_assistant', score:90, reasons:['Virtual Assistant is explicit in the title.'] };
  const titleHits = ANALYTICS_TITLE.filter(re => re.test(title)).length;
  const dutyHits = ANALYTICS_DUTIES.filter(re => re.test(description)).length;
  const analyticsNoise = /\b(?:marketing|sales|financial|business)\s+analyst\b/i.test(title);
  if (titleHits && dutyHits >= 1) {
    const score = Math.min(100, 62 + Math.min(titleHits,2)*9 + Math.min(dutyHits,3)*7);
    return { category:categoryFor(title), score, reasons:[`${titleHits} target-title pattern${titleHits===1?'':'s'} and ${dutyHits} analytics-responsibility/skill signals.`] };
  }
  if (/\banalyst\b/i.test(title) && dutyHits >= 2 && /\b(?:analysis|analytics|insights|reporting|business intelligence)\b/i.test(text))
    return { category:'analytics_specialist', score:68, reasons:['Analyst title plus multiple explicit analytical duties.'] };
  if (!analyticsNoise && /\b(?:assistant|administrator|coordinator|office manager|operations support)\b/i.test(title) && ADMIN_DUTIES.test(description))
    return { category:null, score:0, reasons:['Generic administrative support, not a Virtual Assistant or analytics role.'] };
  return { category:null, score:0, reasons:['No target role title with supporting responsibilities; keyword-only matches are insufficient.'] };
}
function categoryFor(title) {
  if (VA_TITLE.test(title)) return 'virtual_assistant';
  if (/\b(?:power\s*bi|pbi)\b/i.test(title)) return /\bconsultant\b/i.test(title) ? 'power_bi_consultant' : 'power_bi_developer';
  if (/\b(?:business\s+intelligence|bi)\b/i.test(title)) return /\bdeveloper|engineer\b/i.test(title) ? 'business_intelligence_developer' : 'business_intelligence_analyst';
  if (/\breport(?:ing)?\b/i.test(title)) return 'reporting_analyst';
  if (/\bcommercial\b/i.test(title)) return 'commercial_analyst';
  if (/\boperations\b/i.test(title)) return 'operations_analyst';
  if (/\brevenue\b/i.test(title)) return 'revenue_analyst';
  if (/\bcustomer\s+insights?\b/i.test(title)) return 'customer_insights_analyst';
  if (/\bdashboard\b/i.test(title)) return 'dashboard_developer';
  if (/\bdata\b/i.test(title)) return /\breport(?:ing)?\b/i.test(title) ? 'data_reporting_analyst' : 'data_analyst';
  return 'analytics_specialist';
}
// Version 13 kept a remote role with a stated geography in Main and showed the source's own limits: tier5 for
// one location, tier2 for an explicit multi-region scope, tier4 when sponsorship is stated. Version 14 rejects
// those roles and sends the rest to Needs Verification, which emptied the Jobicy and Remote OK part of the feed.
// Those two sources therefore use the version-13 decision and evidence shape; every other source keeps the
// version-14 rule below.
function legacyEvidence(raw, s) {
  const {location,countryList,regions,explicitNigeria,global,regionMulti,countryNigeria,nigeriaTimezoneExcluded,sponsorship,relocation,remote,excludesNigeria,employerSource,desc}=s;
  const workFromAnywhere=raw.worldwide===true||/\banywhere\b/i.test(location);
  const timezoneRestrictions=Array.isArray(raw.timezoneRestrictions)?raw.timezoneRestrictions:[];
  // Version 13 read on-site/hybrid from the location only; descriptions that merely mention a hybrid or
  // office-based arrangement (as several stored Main rows do) were not treated as a location requirement.
  const onsite=/\b(?:on[- ]?site|in[- ]office|office[- ]based)\b/i.test(location);
  const hybrid=/\bhybrid\b/i.test(location);
  const restricted=Boolean(location)||timezoneRestrictions.length>0;
  const remoteScope=global||workFromAnywhere?'worldwide':countryNigeria||explicitNigeria?'includes_nigeria':restricted?'geographically_restricted':'unspecified';
  const evidence={location,countryList,regions,remoteScope,workFromAnywhere,hybrid,timezoneRestrictions,explicitNigeria,global,regionMulti,countryNigeria,nigeriaTimezoneExcluded,sponsorship,relocation,remote,onsite,excludesNigeria,employerCountry:employerSource||null};
  let tier=null,status='rejected',reasons=[];
  if(excludesNigeria) reasons.push('Explicitly excludes Nigeria or the applicant’s region.');
  else if(nigeriaTimezoneExcluded) reasons.push('Source timezone restrictions exclude Nigeria (UTC+1); not treated as Nigeria-eligible.');
  else if((onsite||hybrid)&&!explicitNigeria&&!countryNigeria&&!global&&!relocation&&!sponsorship) reasons.push('Hybrid or on-site location is not accessible from Nigeria; no relocation arrangement confirmed.');
  else if(global||workFromAnywhere) { tier='tier1';status='main';reasons.push('Source explicitly describes worldwide/global eligibility.'); }
  else if(regionMulti&&(countryList.some(c=>/nigeria|^ng$/i.test(c))||/\b(?:nigeria|nigerian)\b/i.test(desc))) { tier='tier2';status='main';reasons.push('International multi-region eligibility has explicit Nigeria evidence.'); }
  else if(countryNigeria||explicitNigeria) { tier='tier3';status='main';reasons.push('Nigeria is explicitly included in the eligible locations.'); }
  else if(sponsorship||relocation) { tier='tier4';status='main';reasons.push(sponsorship?'Remote role; work authorization sponsorship is explicitly stated.':'Relocation support is explicitly stated.'); }
  else if(regionMulti) { tier='tier2';status='main';reasons.push('Remote role with explicit multi-region scope; the location restriction is shown as stated.'); }
  else if(remote&&restricted) { tier='tier5';status='main';reasons.push('Remote role with geography/time-zone restrictions; shown with the source’s stated limits.'); }
  else if(remote) { tier='tier5';status='needs_verification';reasons.push('Relevant remote role, but no source evidence confirms eligible countries.'); }
  else reasons.push('No verifiable remote, Nigeria-country, international-region, sponsorship, or relocation arrangement.');
  return {tier,status,reasons,evidence,remoteType:relocation&&!remote?'relocation':onsite||hybrid?'hybrid':remote?'fully_remote':'unknown'};
}
function normalizeEvidence(raw, employerCountry) {
  const location = String(raw.location || raw.location_policy || raw.jobGeo || '').trim();
  const desc = `${raw.title || ''}\n${raw.description || ''}\n${raw.excerpt || ''}\n${raw.location_policy || ''}\n${location}`;
  const loc = location.toLowerCase();
  const excludesNigeria = /\b(?:not hiring|cannot hire|unable to hire|no applicants?|excluding|exclude|except|not eligible|unavailable to)\b[^.\n]{0,90}\b(?:nigeria|nigerian|africa|african|emea)\b|\b(?:nigeria|nigerian|africa|african)\b[^.\n]{0,60}\b(?:excluded|not eligible|not accepted|not supported|not available)\b/i.test(desc);
  const explicitNigeria = /\b(?:nigeria|nigerian|NG)\b/i.test(location) || /\b(?:hire|hiring|applicants?|candidates?|employees?|workers?)\b[^.\n]{0,70}\b(?:in|from|based in)\s+nigeria\b/i.test(desc);
  const countryList = Array.isArray(raw.eligible_countries) ? raw.eligible_countries.map(String) : Array.isArray(raw.locationRestrictions) ? raw.locationRestrictions.map(String) : [];
  const regions = Array.isArray(raw.eligible_regions) ? raw.eligible_regions.map(String) : [];
  const allGeo = `${location} ${countryList.join(' ')} ${regions.join(' ')}`.toLowerCase();
  const global = /\b(?:worldwide|world-wide|anywhere(?: in the world)?|global(?:ly)?|open to all countries)\b/i.test(location) || raw.worldwide === true;
  const regionMulti = /\b(?:multi[- ]region|multiple countries|international remote|emea|europe,?\s*middle east,?\s*(?:and|&)\s*africa|africa,?\s*(?:middle east|europe)|africa\s*(?:and|&)\s*europe)\b/i.test(allGeo);
  const countryNigeria = raw.himalayasNigeriaEligible === true || countryList.some(c => /^(?:ng|nigeria)$/i.test(c.trim())) || /\b(?:nigeria|nigerian)\b/i.test(location);
  const nigeriaTimezoneExcluded = raw.himalayasTimezoneRestricted === true;
  const sponsorshipNegative = /\b(?:no|without|not available|unavailable|not offered|do not|does not|will not|cannot|don't|doesn't|won't)\b[^.\n]{0,45}\b(?:visa|work[- ]permit)?\s*sponsor(?:ship|ed|s)?\b|\b(?:visa|work[- ]permit) sponsorship (?:is )?(?:not available|not offered|unavailable)\b/i.test(desc);
  const sponsorship = !sponsorshipNegative && (raw.sponsorship_available === true || /\b(?:visa|work[- ]permit|immigration)\s+sponsor(?:ship|ed|s)?\b|\b(?:sponsor|sponsorship)\b[^.\n]{0,60}\b(?:visa|work|relocation|international)\b/i.test(desc));
  const relocationNegative = /\b(?:no|without|not available|unavailable|not offered|do not|does not|will not|cannot)\b[^.\n]{0,45}\brelocation\b|\brelocation (?:support|assistance|package) (?:is )?not available\b/i.test(desc);
  const relocation = !relocationNegative && (raw.relocation_available === true || /\brelocation (?:support|assistance|package|offered|available|provided)\b/i.test(desc));
  const localOnly = /\b(?:must|only|require[ds]?|need to)\b[^.\n]{0,70}\b(?:already have|possess|hold|be authorized|be authorised|work authorization|work authorisation|right to work|work permit)\b[^.\n]{0,70}\b(?:united states|u\.?s\.?|uk|united kingdom|canada|australia|europe|country)\b/i.test(desc) && !sponsorship && !relocation;
  const countryListOnly = countryList.length > 0 && !countryList.some(c => /^(?:ng|nigeria)$/i.test(c.trim())) && !sponsorship && !relocation;
  const foreignCountryOnly = (/\b(?:united states|usa|u\.?s\.?|united kingdom|uk|canada|australia|new zealand|india|germany|france|spain|italy|netherlands|ireland|singapore|philippines)\b/i.test(location) || /\b(?:only hiring in|only hire in|hiring only in|only open to candidates in|restricted to|limited to|candidates must reside in|must reside in|must be located in)\b[^.\n]{0,35}\b(?:united states|usa|u\.?s\.?|united kingdom|uk|canada|australia|new zealand|india|germany|france|spain|italy|netherlands|ireland|singapore|philippines)\b/i.test(desc)) && !sponsorship && !relocation;
  const remote = raw.remote === true || /\b(?:remote|work from anywhere|distributed|work from home)\b/i.test(desc) || /\b(?:remote|anywhere|global|worldwide|emea|africa|europe|nigeria|nigerian)\b/i.test(loc);
  const onsite = /\b(?:on[- ]?site|in[- ]office|office[- ]based|hybrid)\b/i.test(location) || /\b(?:on[- ]?site|in[- ]office|office[- ]based|hybrid position)\b/i.test(desc);
  const employerSource = employerCountry || raw.employer_country || '';
  const africaEmployer = employerSource ? AFRICA_COUNTRIES.test(String(employerSource)) : /\b(?:headquartered|head office|company is based|employer based|based in)\s+(?:in\s+)?(?:nigeria|ghana|kenya|south africa|egypt|ethiopia|uganda|tanzania|rwanda|senegal|morocco|tunisia|cameroon|ivory coast|cote d['’]?ivoire)\b/i.test(desc);
  const source=String(raw.source||'').toLowerCase();
  if(source==='jobicy'||source==='remoteok') return legacyEvidence(raw,{location,countryList,regions,explicitNigeria,global,regionMulti,countryNigeria,nigeriaTimezoneExcluded,sponsorship,relocation,remote,excludesNigeria,employerSource,desc});
  const evidence = { location, countryList, regions, explicitNigeria, global, regionMulti, countryNigeria, nigeriaTimezoneExcluded, sponsorship, relocation, localOnly, remote, onsite, excludesNigeria, employerCountry:employerSource||null };
  let tier=null,status='rejected',reasons=[];
  if (excludesNigeria) reasons.push('Explicitly excludes Nigeria or the applicant’s region.');
  else if (nigeriaTimezoneExcluded) reasons.push('Source timezone restrictions exclude Nigeria (UTC+1); not treated as Nigeria-eligible.');
  else if (localOnly && !explicitNigeria && !countryNigeria && !global) reasons.push('Requires local work authorization without verified Nigeria eligibility or sponsorship.');
  else if (countryListOnly || foreignCountryOnly) reasons.push('Provider location restrictions explicitly exclude Nigeria.');
  else if (onsite && !explicitNigeria && !countryNigeria && !global && !relocation && !sponsorship) reasons.push('Hybrid or on-site location is not accessible from Nigeria; no relocation arrangement confirmed.');
  else if (global) { tier='tier1';status='main';reasons.push('Source explicitly describes worldwide/global eligibility.'); }
  else if (regionMulti && (countryList.some(c=>/nigeria|^ng$/i.test(c)) || /\b(?:nigeria|nigerian)\b/i.test(desc))) { tier='tier2';status='main';reasons.push('International multi-region eligibility has explicit Nigeria evidence.'); }
  else if (countryNigeria || explicitNigeria) { tier='tier3';status='main';reasons.push('Nigeria is explicitly included in the eligible locations.'); }
  else if (sponsorship || relocation) { tier='tier4';status='main';reasons.push(sponsorship?'Work-visa/work-permit sponsorship is explicitly stated.':'Relocation support is explicitly stated.'); }
  else if (remote) { tier='tier5';status='needs_verification';reasons.push('Relevant remote role, but no source evidence confirms eligible countries.'); }
  else reasons.push('No verifiable remote, Nigeria-country, international-region, sponsorship, or relocation arrangement.');
  return {tier,status,reasons,evidence,remoteType:relocation&&!remote?'relocation':onsite?'hybrid':remote?'fully_remote':'unknown'};
}
function ageDays(date,now){return (now.getTime()-date.getTime())/DAY;}
export function evaluateListing(raw,{now=new Date(),employerCountry=null,statusEvidence='source_current',maxPublicationAgeDays=MAX_PUBLICATION_AGE_DAYS}={}){
  const title=String(raw.title||raw.jobTitle||raw.position||'').trim();
  const description=stripHtml(raw.description||raw.jobDescription||raw.excerpt||raw.jobExcerpt||'');
  const isHimalayas=String(raw.source||'').toLowerCase()==='himalayas';
  const sourceUrl=safeHttpsUrl(raw.source_url||raw.url||raw.guid);
  const rawApplication=raw.applicationLink||raw.application_url||raw.apply_url;
  const validApplicationUrl=safeHttpsUrl(rawApplication);
  const appUrl=isHimalayas?(validApplicationUrl?String(rawApplication).trim():null):(validApplicationUrl||sourceUrl);
  const directApplicationAvailable=!!validApplicationUrl&&appUrl!==sourceUrl;
  const employerUrl=safeHttpsUrl(raw.employer_url||raw.companyUrl||raw.company_url||raw.companyWebsite);
  const employerCredibilityScore=employerUrl?55:0;
  const company=String(raw.company||raw.companyName||'').trim();
  const published=asDate(raw.published_at||raw.pubDate||raw.date||raw.epoch);
  const expires=asDate(raw.expires_at||raw.expiryDate);
  const reject=[];
  if(!title)reject.push('missing_title'); if(!company)reject.push('missing_employer');
  if(!description||description.length<35)reject.push('missing_or_insufficient_description');
  if(!sourceUrl)reject.push('invalid_or_missing_https_source_link');
  if(isHimalayas&&!validApplicationUrl)reject.push('invalid_himalayas_application_link');
  else if(!appUrl)reject.push('no_valid_application_or_source_link');
  if(!published)reject.push('missing_or_invalid_publication_date');
  else {const age=ageDays(published,now);if(age<-.0105)reject.push('future_publication_date');if(age>maxPublicationAgeDays)reject.push(maxPublicationAgeDays>30?'publication_older_than_45_days':'publication_older_than_30_days');}
  if(expires&&expires<=now)reject.push('expired_listing');
  const role=roleMatch(title,description);
  if(!role.category)reject.push('irrelevant_or_unsubstantiated_role');
  if(role.category&&!TARGET_CATEGORIES.includes(role.category))reject.push('unsupported_role_category');
  const geography=normalizeEvidence({...raw,title,description},employerCountry);
  if(geography.status==='rejected')reject.push(...geography.reasons.map(reason=>reason.includes('Africa-based')?'africa_based_employer':reason.toLowerCase().includes('exclu')?'explicit_country_or_region_exclusion':reason.includes('authorization')?'local_authorization_without_sponsorship':reason.includes('on-site')?'inaccessible_hybrid_or_onsite':'geography_not_eligible'));
  const decision=reject.length?'rejected':geography.status;
  const score=decision==='rejected'?0:Math.min(100,Math.round(role.score*.43+(geography.tier==='tier1'?25:geography.tier==='tier2'||geography.tier==='tier3'?21:geography.tier==='tier4'?17:4)+(geography.remoteType==='fully_remote'?10:0)+(published?Math.max(0,8-ageDays(published,now)*.27):0)+(raw.salary_min||raw.salary_max||raw.salaryMin||raw.salaryMax?4:0)+(employerCredibilityScore?4:0)+(directApplicationAvailable?5:0)));
  const age=published?Math.max(0,Math.floor(ageDays(published,now))):null;
  const freshness=age==null?'unknown':age<=7?'highest':age<=14?'high':'eligible_15_30';
  const timeAssessment=assessNigeriaWorkOverlap({...raw,description});
  return {decision,rejectionReasons:[...new Set(reject)],reasonCodes:[...new Set(reject)],roleCategory:role.category||'unclassified',roleRelevanceScore:role.score,roleReasons:role.reasons,
    eligibilityTier:decision==='rejected'?null:geography.tier,eligibilityEvidence:geography.evidence,eligibilityReasons:geography.reasons,remoteType:geography.remoteType,
    employerUrl,employerCredibilityScore,directApplicationAvailable,
    timezoneOverlap:timeAssessment.timezoneOverlap,timezoneOverlapHours:timeAssessment.timezoneOverlapHours,candidateTimezoneSupport:timeAssessment.candidateTimezoneSupport,
    employerOriginStatus:geography.evidence.employerCountry?(AFRICA_COUNTRIES.test(String(geography.evidence.employerCountry))?'africa_based':'international'):'unknown',
    matchScore:score,freshness,publicationAgeDays:age,verificationStatus:statusEvidence,title,company,description,sourceUrl,applicationUrl:appUrl,
    publishedAt:published?.toISOString()||null,expiresAt:expires?.toISOString()||null,sourceAttribution:String(raw.source_attribution||raw.source||'')};
}
export function rankListings(listings){
  const weights={tier1:5,tier2:4,tier3:4,tier4:3,tier5:1};
  const role=x=>x.roleRelevanceScore??x.role_relevance_score??0,tier=x=>x.eligibilityTier??x.eligibility_tier,remote=x=>x.remoteType??x.remote_type;
  const age=x=>x.publicationAgeDays??x.publication_age_days??(asDate(x.publishedAt??x.published_at)?Math.max(0,Math.floor((Date.now()-asDate(x.publishedAt??x.published_at).getTime())/DAY)):99);
  const salary=x=>Number(!!(x.salary_min||x.salary_max||x.salaryMin||x.salaryMax)),employer=x=>x.employerCredibilityScore??x.employer_credibility_score??0;
  const direct=x=>Number(!!(x.directApplicationAvailable||(x.application_url&&x.source_url&&x.application_url!==x.source_url)));
  const fresh=x=>age(x)<=7?3:age(x)<=14?2:age(x)<=30?1:0;
  return [...listings].sort((a,b)=>role(b)-role(a)||(weights[tier(b)]||0)-(weights[tier(a)]||0)||Number(remote(b)==='fully_remote')-Number(remote(a)==='fully_remote')||fresh(b)-fresh(a)||salary(b)-salary(a)||employer(b)-employer(a)||direct(b)-direct(a)||age(a)-age(b));
}
export function dedupeListings(listings){
  const seen=new Set();return listings.filter(job=>{const key=`${String(job.company||'').toLocaleLowerCase()}|${String(job.title||'').toLocaleLowerCase().replace(/[^a-z0-9]+/g,' ').trim()}|${(job.publishedAt||job.published_at)?.slice(0,10)||''}`;if(seen.has(key))return false;seen.add(key);return true;});
}
