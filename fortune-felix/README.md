# Ayush Mishra — Job Pipeline

A single-page job dashboard: sources listings from multiple job boards, tracks them
through a pipeline (sourced → applied → interviewing → offer/rejected), and uses Claude
to parse job descriptions and tailor your resume against them.

## Structure

- `index.html` — the entire frontend (no build step, no framework). Sidebar tabs:
  Overview, **Discover Jobs**, Job Database, Pipeline, Add Job, Resume Tailor.
- `api/jobs.js` — Vercel serverless function that aggregates and normalizes jobs from
  multiple sources server-side (avoids CORS, keeps scraping logic off the client).
- `api/anthropic.js` — Vercel serverless proxy to Claude. Keeps `ANTHROPIC_API_KEY`
  server-side; the browser never sees it.

## Deploy

1. `vercel env add ANTHROPIC_API_KEY` (or set it in the Vercel dashboard) — required for
   "Parse with AI" and "Resume Tailor".
2. `vercel --prod`.

Locally: `vercel dev` (plain `open index.html` won't work — the `/api/*` routes need the
Vercel/Node runtime).

## Job sources — what's live vs. what needs a paid key

**Live now, no API key required** (`api/jobs.js`):
- [Remotive](https://remotive.com/api-documentation)
- [RemoteOK](https://remoteok.com/api) (crypto-tagged feed — the most web3-heavy source)
- [Arbeitnow](https://www.arbeitnow.com/api/job-board-api)
- [Himalayas](https://himalayas.app/jobs/api)
- [The Muse](https://www.themuse.com/developers/api/v2) (Product Management, Data Science,
  Software Engineering categories)

Each job is tagged `web3` / `quant` / `product` by keyword-matching its title, description,
and any source tags. Jobs are deduped by company+role and cached for 30 minutes
(`Cache-Control: s-maxage=1800`).

**Not included — these need a paid/authenticated provider, and I didn't want to wire up
API keys or scraping infrastructure on your behalf without checking first:**

| Source | Why it's not live | How to add it |
|---|---|---|
| **Naukri** | No public API; requires scraping (fragile, ToS-sensitive) | Plug in a scraping provider like [JobSpy](https://github.com/speedyapply/JobSpy) (self-hosted) or a RapidAPI Naukri endpoint, then add a source function in `api/jobs.js` following the existing pattern |
| **LinkedIn Jobs** | No public API; official API requires partner approval | Same — JobSpy supports LinkedIn scraping, or use a paid provider (e.g. Proxycurl, SerpApi's LinkedIn Jobs engine) |
| **Twitter/X job postings** | No structured job feed; would need to search tweets by keyword | Requires the paid Twitter API (Basic tier: $200/mo) to search tweets — then an LLM pass to extract company/role/location from free-text tweets |

If you want any of these wired in, the cheapest realistic path is **JobSpy** (open-source,
scrapes Naukri/LinkedIn/Indeed/Glassdoor/ZipRecruiter) run as a small Python service you
host, with `api/jobs.js` calling it as one more source alongside the existing five. Say
the word and I'll build that integration.

## Resume tailoring

Your resume "master profile" (source of truth) lives in `MASTER_PROFILE` at the top of
`index.html`'s script — it's the ground truth Claude tailors from, and it never
fabricates experience not present there. Edit it directly to update your resume content;
there's no separate resume file.

## Data storage

Jobs are stored via `window.storage` if the hosting environment provides it, falling back
to `localStorage`. There's no database — this is a single-user, browser-local tool.
