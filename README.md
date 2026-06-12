# Resume Tracker AI

AI-powered ATS resume builder with STAR-method interview prep, gap analysis,
ATS match scoring, and an application tracker.

```
resume-tracker-ai/
├── index.html          Frontend (single file: HTML + CSS + JS modules)
├── api/
│   ├── generate.js     POST /api/generate  — builds the ATS prompt, calls Claude
│   └── fetch-url.js    POST /api/fetch-url — pulls job-posting / portfolio text
├── lib/
│   └── anthropic.js    Shared Anthropic API gateway (key lives here, server-only)
├── package.json
├── .env.example        Template for ANTHROPIC_API_KEY
└── .gitignore          Keeps .env and node_modules out of git
```

## How it works

The browser never talks to Anthropic directly and never sees your API key:

```
Browser (index.html)
   │  POST /api/generate        { resume, extra, job }
   │  POST /api/fetch-url       { url, kind }
   ▼
Serverless functions (api/*.js)        ←  ANTHROPIC_API_KEY from env
   │  x-api-key + anthropic-version headers
   ▼
Anthropic Messages API (claude-sonnet-4-6)
```

- **/api/generate** sends the three inputs with the ATS rules
  (ALL-CAPS headers, dash bullets, action verbs, STAR-compressed bullets,
  no fabrication) and returns parsed JSON: resume text, STAR+Reflection
  stories, ATS sub-scores, gaps, and 3 tips.
- **/api/fetch-url** tries a direct server-side page fetch first
  (servers aren't subject to browser CORS), falls back to Claude's
  web-search tool for JS-rendered pages, and includes a basic SSRF guard
  (public http/https hosts only).
- Resume **file parsing** (.pdf via pdf.js, .docx via mammoth, .txt) still
  happens entirely in the browser — the file itself is never uploaded;
  only the extracted text is sent when you hit Generate.

## Deploy to Vercel (recommended, ~5 minutes)

1. **Get an API key** at https://console.anthropic.com → API Keys.
   See https://docs.claude.com/en/api/overview for API details.

2. **Push this folder to a GitHub repo** (or use the Vercel CLI below).

3. **Import the repo at https://vercel.com/new.** Framework preset:
   **Other**. No build command, no output directory — Vercel serves
   `index.html` statically and turns each file in `api/` into a
   serverless function automatically.

4. **Add the environment variable** in Project → Settings →
   Environment Variables:
   - Name: `ANTHROPIC_API_KEY`
   - Value: your key
   - Environments: Production (and Preview if you want)

5. **Deploy.** Your app is live at `https://<project>.vercel.app`.

### CLI alternative

```bash
npm i -g vercel
cd resume-tracker-ai
vercel                       # first run links the project
vercel env add ANTHROPIC_API_KEY
vercel --prod
```

### Local development

```bash
cp .env.example .env         # paste your real key into .env
npx vercel dev               # serves index.html + /api/* on localhost:3000
```

(Plain `python -m http.server` won't work — the `/api` routes need the
Vercel dev runtime or any Node server that mounts them.)

## Other hosts

The two functions are standard `(req, res)` Node handlers, so they port
directly to Netlify Functions, Cloudflare Pages Functions (minor adapter),
or a 20-line Express server:

```js
import express from "express";
import generate from "./api/generate.js";
import fetchUrl from "./api/fetch-url.js";

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("."));
app.post("/api/generate", generate);
app.post("/api/fetch-url", fetchUrl);
app.listen(3000);
```

## Production hardening (before sharing publicly)

- **Rate limiting** — serverless instances don't share memory, so use
  Vercel's WAF rules, Upstash Redis, or your host's rate limiter to cap
  requests per IP. Without it, anyone with your URL can spend your tokens.
- **Auth** — the original spec called for Clerk/Auth0; gate `/api/*`
  behind a session before opening this to other users.
- **Cost guardrails** — set a monthly spend limit in the Anthropic
  console; each generation uses one model call (~4K output tokens),
  and each URL fetch may add web-search usage.
- **Persistence** — tracker rows are in-memory per browser session.
  Wire up Postgres (the Prisma schema from your spec) when you're ready.

## Notes

- Legacy binary `.doc` files can't be parsed in-browser; the UI asks the
  user to re-save as `.docx` or paste text.
- Always review generated resumes line by line before submitting —
  the prompt forbids invented employers/dates/credentials, but you are
  responsible for accuracy.
