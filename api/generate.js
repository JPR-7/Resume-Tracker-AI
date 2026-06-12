/**
 * api/generate.js
 * ---------------
 * POST /api/generate
 * Body:    { resume: string, extra: string, job: string }
 * Returns: { company, job_title, resume_text, star_stories[],
 *            ats:{skills,experience,keywords,education,overall},
 *            gaps[], tips[] }
 *
 * Builds the ATS prompt (handout rules + STAR/Reflection stories),
 * calls Claude server-side, parses the strict-JSON reply, and returns
 * clean JSON to the browser.
 */

import { callClaude, extractJson, guardRequest } from "../lib/anthropic.js";

/** Compose the generation prompt from the three user inputs. */
function buildPrompt(resume, extra, job) {
  return `You are an expert ATS resume writer. Using the candidate's current resume, their extra information, and the job posting below, produce a tailored, professional, ATS-friendly resume.

RULES:
1. Simple, clean, ATS-friendly: standard ALL-CAPS section headings (SUMMARY, WORK EXPERIENCE, EDUCATION, SKILLS, plus CERTIFICATIONS if relevant). No columns, tables, or graphics. Consistent date format (e.g., Jan 2022 - Mar 2024).
2. Use the job posting's own words: weave its key skills and phrases in naturally wherever they honestly reflect the candidate's background. Put the most important ones in the SUMMARY and as the first bullet under each job. If the posting mentions something the candidate clearly doesn't have, skip it but report it as a gap.
3. Every bullet starts with a strong action verb (Managed, Designed, Built, Led, Reduced, Validated...). Never 'Responsible for' or 'Helped with'. Each bullet is built on the STAR method, compressed to one line: the action taken in a specific situation plus the result or impact. Use a dash (-) before each bullet.
4. Open with a confident, specific 2-3 sentence summary tailored to this exact job.
5. Name and contact info from the resume at the very top. Clean, consistent spacing. Plain text only.
6. Do not invent employers, titles, dates, degrees, or certifications that are not in the provided material.

ALSO produce, for each major role or project, a full STAR+R story for interview prep with five parts: Situation (context/background), Task (the specific challenge or responsibility), Action (steps taken), Result (outcome and lessons learned), Reflection (what they'd do differently or how they grew).

ALSO score the match between the tailored resume and the posting (0-100) for: skills, experience, keywords, education, and an overall score.

ALSO list gaps (skills or requirements from the posting not clearly in the candidate's background) and exactly 3 specific, actionable quick tips to strengthen this application.

Respond with ONLY a valid JSON object, no markdown fences, no preamble, in exactly this shape:
{"company":"...","job_title":"...","resume_text":"full plain-text resume with \\n line breaks","star_stories":[{"role":"Job title - Company","situation":"...","task":"...","action":"...","result":"...","reflection":"..."}],"ats":{"skills":0,"experience":0,"keywords":0,"education":0,"overall":0},"gaps":["..."],"tips":["...","...","..."]}

=== CANDIDATE'S CURRENT RESUME ===
${resume}

=== EXTRA INFORMATION ===
${extra}

=== JOB POSTING ===
${job}`;
}

export default async function handler(req, res) {
  // Method, shape, and size validation (generous caps; well below
  // the model's context limit but enough for long postings).
  const guard = guardRequest(req, { resume: 60000, extra: 20000, job: 60000 });
  if (!guard.ok) {
    return res.status(guard.status).json({ error: guard.message });
  }

  const resume = (guard.body.resume || "").trim();
  const extra = (guard.body.extra || "").trim() || "Nothing to add.";
  const job = (guard.body.job || "").trim();

  if (!resume || !job) {
    return res
      .status(400)
      .json({ error: "Both resume and job description are required." });
  }

  try {
    const reply = await callClaude({
      prompt: buildPrompt(resume, extra, job),
      maxTokens: 4096, // full resume + STAR stories needs real headroom
    });
    const result = extractJson(reply);
    return res.status(200).json(result);
  } catch (err) {
    console.error("generate failed:", err);
    return res
      .status(err.status || 500)
      .json({ error: err.message || "Generation failed." });
  }
}
