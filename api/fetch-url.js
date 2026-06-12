/**
 * api/fetch-url.js
 * ----------------
 * POST /api/fetch-url
 * Body:    { url: string, kind: "job" | "portfolio" }
 * Returns: { text: string }
 *
 * Two-stage retrieval, cheapest first:
 *
 *   1. DIRECT FETCH — the server requests the page itself (servers are
 *      not subject to browser CORS) and strips the HTML down to text.
 *      Works for plain career pages and personal portfolio sites.
 *
 *   2. CLAUDE + WEB SEARCH — if the direct fetch fails or returns junk
 *      (JS-rendered SPAs, bot walls), fall back to asking Claude to
 *      retrieve the page with its web search tool and return the
 *      content as plain text.
 */

import { callClaude, guardRequest } from "../lib/anthropic.js";

/** Very small HTML -> text reducer; good enough for posting text. */
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** Stage 1: plain server-side fetch of the page. */
async function directFetch(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000); // 10s budget
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // A browser-ish UA avoids the most naive bot filters.
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        accept: "text/html,application/xhtml+xml",
      },
    });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") || "";
    if (!type.includes("html") && !type.includes("text")) return null;

    const text = htmlToText(await response.text());
    // Under ~400 chars usually means a JS shell or a block page.
    return text.length >= 400 ? text.slice(0, 30000) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Stage 2: Claude retrieves the page via its web search tool. */
async function claudeFetch(url, kind) {
  const instruction =
    kind === "job"
      ? "Retrieve the job posting at this URL and return ONLY the posting as plain text: job title, company, location, responsibilities, required and preferred qualifications. No commentary, no markdown."
      : "Retrieve this personal portfolio / website and return ONLY its professional content as plain text: name, roles, experience, projects, skills, education, certifications. No commentary, no markdown.";

  return await callClaude({
    prompt: `${instruction}\n\nURL: ${url}`,
    maxTokens: 3000,
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
  });
}

export default async function handler(req, res) {
  const guard = guardRequest(req, { url: 2000 });
  if (!guard.ok) {
    return res.status(guard.status).json({ error: guard.message });
  }

  const url = (guard.body.url || "").trim();
  const kind = guard.body.kind === "portfolio" ? "portfolio" : "job";

  // Only http(s), and never internal/loopback hosts (basic SSRF guard).
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return res.status(400).json({ error: "That is not a valid URL." });
  }
  const host = parsed.hostname.toLowerCase();
  const isPrivate =
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "[::1]";
  if (!/^https?:$/.test(parsed.protocol) || isPrivate) {
    return res
      .status(400)
      .json({ error: "Only public http(s) URLs are supported." });
  }

  try {
    // Stage 1 — direct fetch.
    let text = await directFetch(url);
    let via = "direct";

    // Stage 2 — Claude + web search fallback.
    if (!text) {
      text = await claudeFetch(url, kind);
      via = "claude";
    }

    if (!text) {
      return res.status(422).json({
        error:
          "Couldn't extract readable content from that page. Some sites (LinkedIn, Workday behind logins) block automated access — paste the text manually instead.",
      });
    }
    return res.status(200).json({ text, via });
  } catch (err) {
    console.error("fetch-url failed:", err);
    return res
      .status(err.status || 500)
      .json({ error: err.message || "Fetch failed." });
  }
}
