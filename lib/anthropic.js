/**
 * lib/anthropic.js
 * ----------------
 * Single, shared gateway to the Anthropic Messages API.
 *
 * The API key lives ONLY here on the server, read from the
 * ANTHROPIC_API_KEY environment variable. The browser never sees it.
 *
 * Docs: https://docs.claude.com/en/api/overview
 */

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6";

/**
 * Call the Messages API.
 *
 * @param {Object}  opts
 * @param {string}  opts.prompt      User-turn prompt text.
 * @param {number} [opts.maxTokens]  Output token budget (default 4096).
 * @param {Array}  [opts.tools]      Optional Anthropic server tools
 *                                   (e.g. the web search tool).
 * @returns {Promise<string>} Concatenated text blocks from the reply.
 * @throws  {Error}           With .status set for upstream HTTP errors.
 */
export async function callClaude({ prompt, maxTokens = 4096, tools }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    const err = new Error(
      "Server is missing ANTHROPIC_API_KEY. Add it in your hosting provider's environment settings."
    );
    err.status = 500;
    throw err;
  }

  const body = {
    model: MODEL,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: prompt }],
  };
  if (tools) body.tools = tools;

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    // Surface a readable upstream error without leaking internals.
    let detail = "";
    try {
      const e = await response.json();
      detail = e?.error?.message || "";
    } catch {
      /* non-JSON error body — ignore */
    }
    const err = new Error(
      `Anthropic API error (${response.status})${detail ? ": " + detail : ""}`
    );
    err.status = response.status === 429 ? 429 : 502;
    throw err;
  }

  const data = await response.json();

  // Tool-use turns interleave with text blocks; collect text by TYPE,
  // never by position.
  return (data.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

/**
 * Extract the first JSON object embedded in a model reply.
 * Strips markdown fences and any stray preamble/postamble.
 *
 * @param {string} text
 * @returns {Object} Parsed JSON.
 * @throws  {Error}  If no parseable object is found.
 */
export function extractJson(text) {
  const cleaned = (text || "").replace(/```json|```/g, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first === -1 || last === -1) {
    const err = new Error("Model reply did not contain a JSON object.");
    err.status = 502;
    throw err;
  }
  return JSON.parse(cleaned.slice(first, last + 1));
}

/**
 * Minimal request guard shared by the API routes:
 * enforces POST + JSON body and per-field size caps.
 *
 * @param {import('http').IncomingMessage & {body:any, method:string}} req
 * @param {Object} limits  Map of fieldName -> max character count.
 * @returns {{ok:true, body:Object} | {ok:false, status:number, message:string}}
 */
export function guardRequest(req, limits) {
  if (req.method !== "POST") {
    return { ok: false, status: 405, message: "Use POST." };
  }
  const body = req.body && typeof req.body === "object" ? req.body : null;
  if (!body) {
    return { ok: false, status: 400, message: "Expected a JSON body." };
  }
  for (const [field, max] of Object.entries(limits)) {
    const v = body[field];
    if (typeof v === "string" && v.length > max) {
      return {
        ok: false,
        status: 413,
        message: `Field "${field}" exceeds ${max.toLocaleString()} characters.`,
      };
    }
  }
  return { ok: true, body };
}
