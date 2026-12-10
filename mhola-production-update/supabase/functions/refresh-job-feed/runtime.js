import { evaluateListing } from './eligibility.mjs';
import { buildHimalayasQueries, normalizeHimalayasJob } from './himalayas-provider.mjs';
import { collectJobs } from './collect.mjs';
import { sliceBatch } from './ats.mjs';
import { COMPANIES } from './companies.mjs';

const SUPPORTED = ['jobicy', 'remoteok', 'himalayas', 'greenhouse', 'lever', 'ashby', 'arbeitnow', 'remotive', 'adzuna'];
// Sources supplied by the provider bundle. Jobicy, Remote OK and Himalayas keep the existing fetchers in this file,
// so the bundle's copies of those three stay switched off (Himalayas also ships disabled in collect.mjs).
const PROVIDER_SOURCES = ['greenhouse', 'lever', 'ashby', 'arbeitnow', 'remotive', 'adzuna'];
const PROVIDER_BATCH_SIZE = 150;
const PROVIDER_MAX_AGE_DAYS = 30;
const SOURCE_LABELS = {jobicy:'Jobicy',remoteok:'Remote OK',himalayas:'Himalayas',greenhouse:'Greenhouse',lever:'Lever',ashby:'Ashby',arbeitnow:'Arbeitnow',remotive:'Remotive',adzuna:'Adzuna'};
// Employer ATS links beat aggregator copies of the same job; same order as normalize.mjs.
const SOURCE_PRIORITY = {greenhouse:1,lever:1,ashby:1,arbeitnow:2,himalayas:3,jobicy:3,remotive:3,remoteok:4,adzuna:5};
const HIMALAYAS_REFRESH_MS = 24 * 60 * 60 * 1000;
const HIMALAYAS_MAX_PAGES_PER_QUERY = 2;
const HIMALAYAS_MAX_AVAILABILITY_CHECKS = 30;
const JOBICY_STATUS_BATCH = 100;
const JOBICY_REFRESH_MS = 60 * 60 * 1000;
const nowISO = () => new Date().toISOString();
// Fingerprint of the running code, so a run can show which build is live. The deployed module has no
// readable file at import.meta.url, so the hash is taken over the source text of the functions listed
// here. The runtime does not run the uploaded file as-is, so the values cannot be reproduced from the
// bundle; they only compare with the values from another deployment.
const SOURCE_PARTS = [['normalizeJob',normalizeJob],['fetchJobicy',fetchJobicy],['fetchRemoteOK',fetchRemoteOK],['fetchHimalayas',fetchHimalayas],['checkHimalayas',checkHimalayas],['verifyHimalayas',verifyHimalayas],['toRawJob',toRawJob],['fetchProviders',fetchProviders],['upsert',upsert],['setHimalayasInactive',setHimalayasInactive],['handler',handler]];
const sha256Hex = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(b=>b.toString(16).padStart(2,'0')).join('');
const sourceSha256 = async () => { try { const parts=Object.fromEntries(await Promise.all(SOURCE_PARTS.map(async ([name,fn])=>[name,await sha256Hex(fn.toString())]))); return {sha256:await sha256Hex(SOURCE_PARTS.map(([,fn])=>fn.toString()).join('\n')),parts}; } catch { return null; } };
const chunk = (items,size) => { const out=[]; for(let i=0;i<items.length;i+=size) out.push(items.slice(i,i+size)); return out; };
// Retry-After is either a number of seconds or an HTTP date; return the resulting time as ISO, or null.
const retryAfterUntil = (value,from) => { if(!value) return null; const s=String(value).trim(),d=/^\d+$/.test(s)?new Date(from.getTime()+Number(s)*1000):new Date(s); return Number.isNaN(d.getTime())?null:d.toISOString(); };
const reply = (body, status=200) => new Response(JSON.stringify(body), {status, headers:{'content-type':'application/json','cache-control':'no-store'}});
const text = x => String(x||'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim().slice(0,30000);
const date = x => { if(!x) return null; const d=new Date(/^\d{9,13}$/.test(String(x))?(Number(x)<1e11?Number(x)*1000:Number(x)):x); return Number.isNaN(+d)?null:d; };
const https = x => { try { const u=new URL(String(x||'')); return u.protocol==='https:'&&!u.username&&!u.password?u.toString():null; } catch { return null; } };
async function get(url, init={}) {
  const r=await fetch(url,{...init,headers:{'user-agent':'mhola_careers/1.0','accept':'application/json',...(init.headers||{})},signal:AbortSignal.timeout(25000)});
  if(!r.ok) { const e=Error(`HTTP ${r.status}`); e.status=r.status; e.retryAfter=r.headers.get('retry-after'); throw e; }
  return r.json();
}
async function db(path,init={}) {
  const base=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if(!base||!key) throw Error('Database credentials missing');
  const r=await fetch(`${base.replace(/\/$/,'')}/rest/v1/${path}`,{...init,headers:{apikey:key,authorization:`Bearer ${key}`,'content-type':'application/json',...(init.headers||{})},signal:AbortSignal.timeout(25000)});
  if(!r.ok) throw Error(`Database HTTP ${r.status}: ${(await r.text()).slice(0,300)}`);
  const t=await r.text(); return t?JSON.parse(t):null;
}
function normalizeJob(raw,source,statusEvidence='source_current') {
  const providerJob=source==='himalayas'&&raw&&typeof raw.guid==='string'?normalizeHimalayasJob(raw):raw;
  if(!providerJob)return null;
  const x={...providerJob,...raw,source,description:text(raw.description||raw.excerpt||'')};
  const a=evaluateListing(x,{now:new Date(),statusEvidence});
  const reasons=[...(a.roleReasons||[]),...(a.eligibilityReasons||[]),...(a.rejectionReasons||[])];
  const decision=a.decision;
  const eligible=(decision==='main'||decision==='needs_verification');
  const desc=a.description;
  const employerCountry=String(raw.employer_country||'');
  return {
    source,source_id:String(raw.source_id||a.sourceUrl||''),source_url:a.sourceUrl,application_url:a.applicationUrl,
    title:a.title,company:a.company,description:desc,published_at:a.publishedAt,expires_at:a.expiresAt,
    location_policy:String(raw.location||'Remote eligibility not specified').slice(0,1000),role_category:a.roleCategory,
    feed_status:decision,eligibility_tier:a.eligibilityTier,eligible_countries:Array.isArray(raw.eligible_countries)?raw.eligible_countries:[],
    eligible_regions:Array.isArray(raw.eligible_regions)?raw.eligible_regions:[],excluded_countries:Array.isArray(raw.excluded_countries)?raw.excluded_countries:[],
    remote_type:a.remoteType,timezone_requirement:raw.timezone_requirement||null,timezone_overlap:a.timezoneOverlap,
    timezone_overlap_hours:a.timezoneOverlapHours,candidate_timezone_support:a.candidateTimezoneSupport,
    sponsorship_available:!!raw.sponsorship_available,relocation_available:!!raw.relocation_available,
    employer_country:employerCountry||null,employer_url:https(raw.employer_url),
    employer_credibility_score:a.employerCredibilityScore,
    employer_origin_status:a.employerOriginStatus||'unknown',role_relevance_score:a.roleRelevanceScore,
    match_score:a.matchScore,match_level:a.matchScore>=80?'strong':a.matchScore>=65?'good':'possible',
    match_reasons:reasons,eligibility_evidence:{...(a.eligibilityEvidence||{}),reason:(a.eligibilityReasons||[]).join(' ')},
    verification_status:statusEvidence,verified_at:nowISO(),is_active:eligible,
    salary_min:Number(raw.salary_min)||null,salary_max:Number(raw.salary_max)||null,
    salary_currency:String(raw.salary_currency||''),salary_period:String(raw.salary_period||''),
    employment_type:String(raw.employment_type||''),source_attribution:String(raw.source_attribution||SOURCE_LABELS[source]||source),
    dedupe_key:`${a.company.toLowerCase()}|${a.title.toLowerCase()}|${a.publishedAt?.slice(0,10)||''}`
  };
}
async function fetchJobicy() {
  const map=new Map();
  for(const term of ['data analyst,power bi,business intelligence','reporting analyst,commercial analyst,operations analyst,revenue analyst','customer insights,analytics specialist,dashboard developer,virtual assistant']) {
    const p=new URLSearchParams({count:'100',tag:term}); const d=await get(`https://jobicy.com/api/jobs?${p}`);
    if(d.success===false) throw Error(d.error||'Jobicy unsuccessful');
    for(const x of d.jobs||[]) if(x.id) map.set(String(x.id),{source_id:String(x.id),source_url:x.url,application_url:x.url,title:x.jobTitle,company:x.companyName,description:x.jobDescription||x.jobExcerpt,published_at:x.pubDate,expires_at:x.expiryDate,location:x.jobGeo,remote:true,employment_type:Array.isArray(x.jobType)?x.jobType.join(', '):x.jobType,salary_min:x.salaryMin,salary_max:x.salaryMax,salary_currency:x.salaryCurrency,salary_period:x.salaryPeriod,employer_country:x.companyLocation,employer_url:x.companyUrl,source_attribution:'Jobicy'});
  }
  return [...map.values()];
}
async function fetchRemoteOK() {
  const d=await get('https://remoteok.com/api');
  if(!Array.isArray(d)||!d.length||typeof d[0]?.legal!=='string'||!/link back/i.test(d[0].legal)||!/mention Remote OK as a source/i.test(d[0].legal)) throw Error('Remote OK API terms unavailable');
  return d.slice(1).filter(x=>x&&typeof x==='object'&&(x.id||x.slug||x.url)).map(x=>({source_id:String(x.id||x.slug||x.url),source_url:x.url&&String(x.url).startsWith('http')?x.url:`https://remoteok.com/remote-jobs/${x.id||x.slug}`,application_url:x.apply_url||x.url,title:x.position,company:x.company,description:x.description,published_at:x.date||x.epoch,expires_at:x.expiry,location:x.location,remote:true,employer_country:x.company_location,employer_url:x.company_url,employment_type:x.job_type,salary_min:x.salary_min,salary_max:x.salary_max,salary_currency:x.salary_currency,source_attribution:'Remote OK'}));
}
async function fetchHimalayas() {
  const found=new Map(), queries=buildHimalayasQueries(); let requestCount=0, truncated=false;
  for(const query of queries) {
    let empty=false;
    for(let page=1;page<=HIMALAYAS_MAX_PAGES_PER_QUERY;page++) {
      const params=new URLSearchParams({...query,page:String(page)});
      const data=await get(`https://himalayas.app/jobs/api/search?${params}`); requestCount++;
      if(!Array.isArray(data.jobs)) throw Error('Himalayas response had no jobs array');
      if(data.jobs.length===0) { empty=true; break; }
      for(const item of data.jobs) {
        const normalized=normalizeHimalayasJob(item);
        if(normalized) found.set(normalized.source_id,normalized);
      }
      // The API documentation says pages may be short before the end; only an empty page ends pagination.
    }
    if(!empty) truncated=true;
  }
  return {jobs:[...found.values()],requestCount,paginationTruncated:truncated};
}
async function checkHimalayas(raw) {
  const path=String(raw.himalayas_job_path||'');
  if(!path.startsWith('/companies/')||path.includes('..')) throw Error('Invalid Himalayas job path');
  const response=await fetch(`https://himalayas.app/jobs/api${path}`,{headers:{'user-agent':'mhola_careers/1.0','accept':'application/json'},signal:AbortSignal.timeout(20000)});
  if(response.status===410||response.status===404) return {status:'closed'};
  if(!response.ok) throw Error(`Himalayas availability HTTP ${response.status}`);
  const payload=await response.json();
  if(!payload?.job||typeof payload.job!=='object') return {status:'closed'};
  const fresh=normalizeHimalayasJob(payload.job);
  if(!fresh||new URL(fresh.source_url).pathname!==path) return {status:'closed'};
  return {status:'active',job:fresh};
}
async function verifyHimalayas(rawJobs) {
  const accepted=[],current=[],closed=[],errors=[]; let cursor=0;
  const candidates=rawJobs.map(raw=>({raw,row:normalizeJob(raw,'himalayas','source_current')})).filter(x=>x.row&&x.row.is_active);
  const toCheck=candidates.slice(0,HIMALAYAS_MAX_AVAILABILITY_CHECKS),deferred=candidates.slice(HIMALAYAS_MAX_AVAILABILITY_CHECKS);
  current.push(...deferred.map(x=>x.row));
  async function worker(){
    while(cursor<toCheck.length){const {raw,row:first}=toCheck[cursor++];
      try {const checked=await checkHimalayas(raw);if(checked.status==='closed'){closed.push(raw.source_id);continue}const row=normalizeJob(checked.job,'himalayas','confirmed_active');if(row?.is_active)accepted.push(row);else closed.push(raw.source_id)}
      catch(e){errors.push({source_id:raw.source_id,error:String(e.message||e).slice(0,120)});current.push(first)}
    }
  }
  await Promise.all(Array.from({length:Math.min(4,toCheck.length)},worker));
  return {accepted,current,closed,errors,availabilityChecks:toCheck.length};
}
// Map a bundle job (camelCase) onto the raw shape normalizeJob/evaluateListing already understand.
function toRawJob(job) {
  return {
    source_id:job.sourceId,source_url:job.url,application_url:job.applyUrl||job.url,
    title:job.title,company:job.company,description:job.description,published_at:job.postedAt,
    location:job.location,remote:job.remote===true,employment_type:job.employmentType||'',
    salary_min:job.salaryMin,salary_max:job.salaryMax,salary_currency:job.salaryCurrency||'',
    source_attribution:job.attribution||SOURCE_LABELS[job.source]||job.source
  };
}
function providerFeeds() {
  // Adzuna must stay undefined until its secrets exist: any object here switches the feed on, and collect.mjs
  // only consults its own secret check when the option is absent.
  const adzuna=Deno.env.get('ADZUNA_APP_ID')&&Deno.env.get('ADZUNA_APP_KEY')?{}:undefined;
  return {jobicy:false,remoteok:false,himalayas:false,arbeitnow:{maxPages:3},remotive:{},adzuna};
}
async function fetchProviders(batch,feeds) {
  const collected=await collectJobs({companies:sliceBatch(COMPANIES,batch,PROVIDER_BATCH_SIZE),feeds,keywords:[],maxAgeDays:PROVIDER_MAX_AGE_DAYS,concurrency:8});
  const bySource=new Map(PROVIDER_SOURCES.map(source=>[source,[]]));
  for(const job of collected.jobs) bySource.get(job.source)?.push(toRawJob(job));
  return {bySource,errors:collected.errors,collected:collected.stats.fetched||{}};
}
async function upsert(path,rows,conflict) {
  for(let i=0;i<rows.length;i+=100) await db(`${path}?on_conflict=${encodeURIComponent(conflict)}`,{method:'POST',headers:{prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows.slice(i,i+100))});
}
async function setHimalayasInactive(sourceId,now,status) {
  const encoded=encodeURIComponent(sourceId);
  await db(`job_feed?source=eq.himalayas&source_id=eq.${encoded}`,{method:'PATCH',headers:{prefer:'return=minimal'},body:JSON.stringify({is_active:false,feed_status:'inactive',verification_status:status,verified_at:now})});
}
async function handler(req) {
  if(req.method!=='POST') return reply({error:'Method not allowed'},405);
  const secret=Deno.env.get('JOBS_REFRESH_SECRET')||'';
  if(!secret||req.headers.get('x-northstar-refresh-secret')!==secret) return reply({error:'Unauthorized'},401);
  const now=new Date(),iso=now.toISOString(); let runId=null,provider={},failures={},stats={};
  try {
    const syncRows=await db('job_feed_sync?select=provider_status&id=eq.true');
    const previous=sanitizeProviderStatus(syncRows?.[0]?.provider_status||{});
    const hLast=Date.parse(previous.himalayas?.last_fetched_at||'');
    const himalayasDue=!Number.isFinite(hLast)||now.getTime()-hLast>=HIMALAYAS_REFRESH_MS;
    const jLast=Date.parse(previous.jobicy?.last_fetched_at||'');
    const jobicyDue=!Number.isFinite(jLast)||now.getTime()-jLast>=JOBICY_REFRESH_MS;
    const run=await db('job_feed_refresh_runs',{method:'POST',headers:{prefer:'return=representation'},body:JSON.stringify({started_at:iso,status:'running'})});
    runId=run?.[0]?.id||null;
    const batch=Number(new URL(req.url).searchParams.get('batch')??new Date().getUTCHours());
    const feeds=providerFeeds();
    const names=[...(jobicyDue?['jobicy']:[]),'remoteok',...(himalayasDue?['himalayas']:[]),'providers'];
    const results=await Promise.allSettled([...(jobicyDue?[fetchJobicy()]:[]),fetchRemoteOK(),...(himalayasDue?[fetchHimalayas()]:[]),fetchProviders(Number.isFinite(batch)?batch:0,feeds)]);
    let feed=[]; const resultByName=new Map(names.map((name,i)=>[name,results[i]]));
    for(const source of ['jobicy','remoteok','himalayas']) {
      if(source==='jobicy'&&!jobicyDue) {
        provider.jobicy={...(previous.jobicy||{}),ok:true,skipped_due_to_cadence:true};
        stats.jobicy={skipped_due_to_cadence:true,last_fetched_at:previous.jobicy?.last_fetched_at||null}; continue;
      }
      if(source==='himalayas'&&!himalayasDue) {
        provider.himalayas={...(previous.himalayas||{}),ok:true,skipped_due_to_cadence:true};
        stats.himalayas={skipped_due_to_cadence:true,last_fetched_at:previous.himalayas?.last_fetched_at||null}; continue;
      }
      const settled=resultByName.get(source);
      if(settled.status==='rejected') {
        provider[source]={...(previous[source]||{}),ok:false,temporarily_unavailable:true,error:String(settled.reason?.message||'Provider failed').slice(0,200)};
        failures[source]=provider[source].error; continue;
      }
      const providerRows=settled.value;
      if(source==='himalayas') {
        const {jobs,requestCount,paginationTruncated}=providerRows;
        const checked=await verifyHimalayas(jobs);
        for(const sourceId of checked.closed) await setHimalayasInactive(sourceId,iso,'closed');
        const rows=[...checked.accepted,...checked.current]; feed.push(...rows);
        provider.himalayas={ok:true,fetched:jobs.length,last_fetched_at:iso,api_requests:requestCount,availability_checks:checked.availabilityChecks,availability_checks_deferred:checked.current.length,availability_check_failures:checked.errors.length,pagination_truncated:paginationTruncated};
        stats.himalayas={fetched:jobs.length,matched:rows.length,placed_main:rows.filter(x=>x.feed_status==='main').length,needs_verification:rows.filter(x=>x.feed_status==='needs_verification').length,closed:checked.closed.length,availability_check_failures:checked.errors.length,pagination_truncated:paginationTruncated};
        for(const error of checked.errors) failures[`himalayas_detail_${error.source_id}`]=error.error;
        continue;
      }
      const raw=providerRows, rows=raw.map(x=>normalizeJob(x,source,source==='jobicy'?'confirmed_active':'source_current'));
      provider[source]={ok:true,fetched:raw.length,last_fetched_at:iso};
      if(source==='jobicy') {
        const active=rows.filter(x=>x.is_active),ids=active.map(x=>x.source_id).filter(x=>/^\d+$/.test(x));
        if(ids.length) {
          try {
            // Jobicy accepts at most 100 ids per status request; batch them and merge the results.
            const map=new Map();
            for(const batch of chunk(ids,JOBICY_STATUS_BATCH)) {
              const check=await get(`https://jobicy.com/api/jobs/status?ids=${batch.join(',')}`);
              for(const x of check.jobs||[]) map.set(String(x.id),x.status);
            }
            for(const row of active) { if(map.get(row.source_id)==='active') feed.push(row); else {row.is_active=false;row.feed_status='inactive';row.verification_status=map.get(row.source_id)==='closed'?'closed':'failed_verification';} }
          } catch(e) { provider.jobicy.availability_check='temporarily_unavailable';const until=retryAfterUntil(e.retryAfter,now);if(until)provider.jobicy.retry_after_until=until;failures.jobicy_status=String(e.message||e).slice(0,200); }
        }
      } else feed.push(...rows.filter(x=>x.is_active));
      stats[source]={fetched:raw.length,matched:rows.filter(x=>x.role_category!=='unclassified').length,placed_main:rows.filter(x=>x.feed_status==='main').length,needs_verification:rows.filter(x=>x.feed_status==='needs_verification').length,rejected:rows.filter(x=>x.feed_status==='rejected').length};
    }
    const bundle=resultByName.get('providers');
    if(bundle.status==='rejected') {
      const message=String(bundle.reason?.message||'Provider bundle failed').slice(0,200);
      for(const source of PROVIDER_SOURCES) { provider[source]={...(previous[source]||{}),ok:false,temporarily_unavailable:true,error:message}; failures[source]=message; }
    } else {
      const {bySource,errors:providerErrors,collected}=bundle.value;
      for(const source of PROVIDER_SOURCES) {
        if(source==='adzuna'&&feeds.adzuna===undefined) { provider.adzuna={ok:true,skipped_not_configured:true}; stats.adzuna={skipped_not_configured:true}; continue; }
        const raw=bySource.get(source)||[], rows=raw.map(x=>normalizeJob(x,source,'source_current'));
        const sourceErrors=providerErrors.filter(x=>x.source===source), feedError=sourceErrors.find(x=>!x.company), boardErrors=sourceErrors.filter(x=>x.company);
        if(feedError) provider[source]={...(previous[source]||{}),ok:false,temporarily_unavailable:true,error:String(feedError.message||'Provider failed').slice(0,200)};
        else provider[source]={ok:true,fetched:raw.length,collected:collected[source]||0,last_fetched_at:iso,...(boardErrors.length?{board_errors:boardErrors.length}:{})};
        for(const x of sourceErrors) failures[`${source}_${x.company||'feed'}`]=String(x.message||'Provider failed').slice(0,200);
        feed.push(...rows.filter(x=>x.is_active));
        stats[source]={fetched:raw.length,matched:rows.filter(x=>x.role_category!=='unclassified').length,placed_main:rows.filter(x=>x.feed_status==='main').length,needs_verification:rows.filter(x=>x.feed_status==='needs_verification').length,rejected:rows.filter(x=>x.feed_status==='rejected').length};
      }
    }
    let unique=[],keys=new Set();
    // Stable sort by source priority, so an employer ATS posting wins over an aggregator copy with the same dedupe key.
    for(const row of [...feed].sort((a,b)=>(SOURCE_PRIORITY[a.source]??9)-(SOURCE_PRIORITY[b.source]??9))) { if(keys.has(row.dedupe_key)) continue; keys.add(row.dedupe_key); unique.push(row); }
    if(unique.length) await upsert('job_feed',unique,'source,source_id');
    const audit=unique.map(x=>({source:x.source,source_id:x.source_id,run_id:runId,last_seen_at:iso,title:x.title,company:x.company,source_url:x.source_url,application_url:x.application_url,published_at:x.published_at,source_location:x.location_policy,employer_country:x.employer_country,decision:x.feed_status,rejection_reason:x.eligibility_evidence?.reason||null,reason_codes:x.match_reasons||[],normalized_payload:{role_category:x.role_category,eligibility_tier:x.eligibility_tier,verification_status:x.verification_status,score:x.match_score},raw_payload:{}}));
    if(audit.length) await upsert('job_feed_candidate_audit',audit,'source,source_id');
    // Deactivate expired Himalayas roles explicitly to meet the provider's API terms.
    await db(`job_feed?source=eq.himalayas&is_active=eq.true&expires_at=lte.${encodeURIComponent(iso)}`,{method:'PATCH',headers:{prefer:'return=minimal'},body:JSON.stringify({is_active:false,feed_status:'inactive',verification_status:'expired',verified_at:iso})});
    const [main,verify]=await Promise.all([db('job_feed?select=id&is_active=eq.true&feed_status=eq.main&limit=1000'),db('job_feed?select=id&is_active=eq.true&feed_status=eq.needs_verification&limit=1000')]);
    const pipeline={main_visible:main.length,needs_verification_visible:verify.length,candidate_count:unique.length,provider_failures:failures};
    const nextStatus={...previous,...provider};
    await db('job_feed_sync?id=eq.true',{method:'PATCH',headers:{prefer:'return=minimal'},body:JSON.stringify({last_attempt_at:iso,last_success_at:iso,total_listings:main.length,needs_verification_count:verify.length,provider_status:nextStatus,last_run_id:runId,updated_at:iso})});
    const partial=Object.values(provider).some(x=>!x.ok)||Object.keys(failures).length>0;
    await db(`job_feed_refresh_runs?id=eq.${runId}`,{method:'PATCH',headers:{prefer:'return=minimal'},body:JSON.stringify({completed_at:nowISO(),status:partial?'partial':'success',source_stats:stats,pipeline_stats:pipeline,error_message:Object.keys(failures).length?JSON.stringify(failures).slice(0,400):null})});
    const fingerprint=await sourceSha256();
    return reply({success:true,checked_at:iso,active_listings:main.length,needs_verification:verify.length,provider_status:provider,run_id:runId,source_sha256:fingerprint?.sha256??null,source_sha256_parts:fingerprint?.parts??null});
  } catch(e) {
    try { if(runId) await db(`job_feed_refresh_runs?id=eq.${runId}`,{method:'PATCH',headers:{prefer:'return=minimal'},body:JSON.stringify({completed_at:nowISO(),status:'failed',source_stats:stats,pipeline_stats:{provider_failures:failures},error_message:String(e.message||e).slice(0,400)})}); } catch {}
    return reply({error:'Job-feed refresh failed; existing listing state was not bulk-deactivated',message:String(e.message||e).slice(0,250),run_id:runId},500);
  }
}
Deno.serve(handler);

function sanitizeProviderStatus(value) { return value && typeof value==='object'&&!Array.isArray(value)?value:{}; }
