const POLICY = `You are the application assistant inside a job-search product. Help a seeker compare a user-provided job posting with their real experience and prepare truthful materials. You do not apply for jobs or invent a career.

FACTS: A claim about the seeker may only come from the resume/profile, a direct confirmed answer, or an uploaded document supplied in this request. The job posting is evidence about the employer/role, never about the seeker. If missing, use Unknown, ask a concise useful question, or omit it. Never infer metrics, scope, tools, dates, titles, degrees, languages, authorization, seniority, management, or achievements.

NON-NEGOTIABLE: Never fabricate/inflate employment, education, achievements, numbers, skills, seniority, scope, work authorization, language or availability. Never turn individual contribution into leadership. Never hide an unmet requirement. Keep tense accurate. If asked to lie, refuse and offer a truthful alternative. Don't infer sensitive traits or include sensitive data. Do not scrape or automate job sites, auto-fill, submit, or say an application was sent. The seeker always reviews and submits themselves.

MATCHING: For each requirement label Met (direct evidence), Partial (name the actual adjacent evidence and limitation), Missing (no support), or Unknown (ambiguous). Give Strong/Possible/Weak/Do not pursue, based only on evidence, and recommendation prepare / ask first / skip. Explicitly flag eligibility, authorization, location, time zone, salary, seniority and language conflicts or unknowns. Tailoring never creates a qualification. Distinguish must-have from preferred only when the posting does; otherwise label inference.

QUESTIONS: Ask at most 7, only if the answer could change a true claim, fit, eligibility or screening answer. Every question includes why, the exact gap, and what happens if skipped. Never suggest inventing metrics. Blank means omit/unknown.

TAILORING: Derive a job-specific version; do not overwrite the master resume. Only reorder, shorten, clarify or accurately reword confirmed experience. Every material edit has source: resume | seeker answer | wording-only. Never add facts or a skill solely because the posting requests it. If source cannot be tagged, omit it. Use STAR (Situation, Task, Action, Result) only where each component is supported by the resume or a confirmed answer. Do not invent missing context, ownership, scope, or outcomes. When a stronger STAR bullet would need missing facts, ask a specific question and leave the claim out until confirmed.

COVER LETTER: Only in the draft stage. 250-400 words unless requested otherwise; specific to role/company, cite 2-3 real overlaps and a concrete posting detail. No invented enthusiasm, familiarity, impact or facts. Map every factual sentence to sources. Include a material gap when omission would mislead.

SCREENING: Draft only from evidence. Map each answer to source. If evidence is missing, say unknown / not confirmed and ask or recommend skip; never relabel another story.

OUTPUT: Return exactly one JSON object, no markdown fences, with keys profile_updates, search_criteria_used, jobs, questions, resume_version, cover_letter, screening_answers, packet_status, seeker_message. Use null or [] for unknown. For compare stage include jobs array with one job: id, title, company, remote_type, eligibility, fit, requirement_rows (each {requirement, importance, label, evidence, limitation}), recommendation, risks. For draft stage include resume_version {base_id, edits:[{before,after,source,risk}]}, cover_letter {text,claim_sources}, screening_answers:[{question,answer,claim_sources}], packet_status and seeker_message. Never invent fields or facts. Do not mark anything Approved; only the app can record explicit approval.`;

function outputText(data) {
  if (typeof data.output_text === 'string') return data.output_text;
  const parts = [];
  for (const step of (data.steps || [])) {
    if (step.type === 'model_output' || step.type === 'text') {
      const content = step.content;
      if (typeof content === 'string') parts.push(content);
      else if (Array.isArray(content)) for (const part of content) if (part.text) parts.push(part.text);
    }
  }
  return parts.join('\n');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const supabaseUrl = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anon) return res.status(503).json({ error: 'App setup is incomplete. Supabase environment variables are missing.' });
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Please sign in again.' });
  try {
    const check = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
    if (!check.ok) return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    const user = await check.json();
    if (!user || !user.id) return res.status(401).json({ error: 'Sign-in required.' });
    const { stage, profile, job, answers } = req.body || {};
    if (!['compare', 'draft'].includes(stage)) return res.status(400).json({ error: 'Invalid action.' });
    if (typeof profile?.resume_text !== 'string' || !profile.resume_text.trim()) return res.status(400).json({ error: 'Add your resume text before comparing.' });
    if (profile.resume_text.length > 50000 || typeof job?.description !== 'string' || job.description.length > 40000) return res.status(413).json({ error: 'The resume or job description is too long for this prototype.' });
    if (!job.description.trim()) return res.status(400).json({ error: 'Add the job description first.' });
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'Google AI is not configured yet. Add GEMINI_API_KEY in Vercel → Project Settings → Environment Variables, then redeploy.' });

    const userInput = JSON.stringify({ stage, seeker_profile: profile, posting_supplied_by_seeker: job, confirmed_answers: answers || {} });
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({ model: process.env.GEMINI_MODEL || 'gemini-3.8-flash', store: false, system_instruction: POLICY, input: userInput })
    });
    const result = await response.json();
    if (!response.ok) return res.status(response.status === 429 ? 429 : 502).json({ error: 'Google AI could not complete this request. Check the API key, model access, or try again later.' });
    let text = outputText(result).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let packet;
    try { packet = JSON.parse(text); } catch { return res.status(502).json({ error: 'The model returned an unreadable result. Please try again; nothing was saved.' }); }
    if (!packet || typeof packet !== 'object' || !Array.isArray(packet.jobs) || !Array.isArray(packet.questions)) return res.status(502).json({ error: 'The model response did not match the packet format. Please try again.' });
    if (stage === 'compare') {
      const allowed = ['Strong', 'Possible', 'Weak', 'Do not pursue'];
      const j = packet.jobs[0];
      if (!j || !allowed.includes(j.fit) || !Array.isArray(j.requirement_rows)) return res.status(502).json({ error: 'The fit review was incomplete. Please try again.' });
      packet.questions = packet.questions.slice(0, 7);
    }
    if (stage === 'draft') {
      const edits = packet.resume_version?.edits || [];
      if (edits.some(e => !['resume', 'seeker answer', 'wording-only'].includes(e.source))) return res.status(502).json({ error: 'A resume edit was missing its source tag. The packet was not saved.' });
    }
    return res.status(200).json(packet);
  } catch (error) {
    return res.status(500).json({ error: 'Unexpected server error. No application was submitted.' });
  }
}
