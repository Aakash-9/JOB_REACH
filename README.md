# JobReach

An independent, working local prototype of an AI hiring marketplace, in the model of [Elip](https://tryelip.ai): free for candidates,
and companies pay 10% of first-year base salary only when they hire, refunded if the hire leaves within 90 days.

The hard part of that model is the paying side. A company has no reason to answer "use our platform". It does answer
"here are three people for the role you opened last week". JobReach does that end to end:

**Radar → Shortlist → the company asks for an intro → the candidate says yes → interview → hire → fee.**

## The loop

| Step | Who acts | Where | What happens |
|---|---|---|---|
| 1. Signal | JobReach team | `/radar` | Companies ranked by roles opened on their own career board in the last 14 days (official Greenhouse, Lever and Ashby APIs). Stale listings (90+ days, talent pools) don't count. |
| 2. Shortlist | JobReach team | `/radar` → **Build shortlist** | Up to 3 opted-in candidates who score *Fit* or better for that exact role. One shortlist per role. |
| 3. Send | JobReach team | `/pipeline` | A private company link plus a ready email to the company's public hiring contact. The team sends it from their own mail, then clicks "I sent it". |
| 4. Company asks | The company | `/s/<token>` (no login) | Anonymised profiles: headline, years, the skills the posting asks for that the resume shows, the resume lines that prove them, and what's missing. No name, email, phone, link or employer. One click: **Request intro**. |
| 5. Candidate says yes | The candidate | `/i/<token>` (in real use this arrives by email), plus a banner in their chat | "Razorpay wants to meet you." They see exactly what the company saw. **Yes, introduce me** or **Not now**. |
| 6. Intro, interview, hire | JobReach team | `/pipeline` | A ready intro email for both sides. Mark interviewing, type the first-year base salary from the offer, mark hired. |
| 7. Fee | | `/pipeline` | 10% of the salary, with the 90-day refund window and its end date. Totals show fees earned, the amount still refundable, and a forecast from interviews where a salary was entered. |

Rules the code enforces (tested in `tests/shortlists.test.ts`):
- Only candidates who tick "Put an anonymised version of my profile on shortlists" on their profile are ever shortlisted. If one withdraws before agreeing to an intro, they drop off the company's page.
- The team can't click the company's request or the candidate's yes for them. Those happen only on their own private links (unguessable 24-character tokens, rate limited, not indexed).
- Salaries are typed in from the offer, never estimated. Nothing is emailed by the app.
- To demo on one laptop, `/pipeline` can add 6 **labelled sample candidates** (invented people, no real employers, no usable password) and remove them in one click.

Code: `src/features/shortlists/` (`service.ts` is the loop, `anon.ts` handles redaction and fees, `samples.ts` the demo data), pages in `src/app/s`, `src/app/i` and `src/app/(app)/pipeline`, actions in `src/app/shortlist-actions.ts`.

## Hiring Radar

- **Real-vacancy check on every job (candidate chat).** Each job is labelled Fresh (≤7 days), Active (≤30), Aging (≤90) or Likely stale (90+ days, or a standing talent pool), with what the date is based on. Stale listings are set aside. Ashby does not publish the original date, so an Ashby role is dated only when it appears after JobReach started watching the board. Roles taken down and posted again are flagged.
- **`/radar`, "Who's hiring right now."** Companies are ranked by new roles in the last 14 days and roles taken down in the last 30 (usually filled), minus stale listings. It can be filtered to roles in India or remote. **"Find more companies"** adds boards from the links employers put in their own Hacker News hiring posts. No board tokens are guessed.
- Code: `src/features/radar/signals.ts` (pure, tested in `tests/radar.test.ts`) and `src/features/radar/service.ts`. The weights are a simple linear score, ready to be refit against real placement outcomes.

## Reach the person hiring

It works as a chat:

1. **What role?** and **where?** (a city, "Remote", or "Anywhere").
2. **Your resume.** JobReach reads your skills and your own experience lines from it.
3. **Jobs you can email.** Each result is an active job with a published hiring email, a fit score ("You match: React, TypeScript"), and where the email came from.
4. **A ready draft.** It covers who you are, a line in the company's own words about what they're building, and where you can help, quoting your own resume lines. You review it, attach your resume, and send it from Gmail or your mail app. JobReach never sends anything.
5. **"I sent it"** tracks the job as applied and reminds you to follow up in 7 days.

Where the emails come from:
- **Hacker News "Who is hiring?"**: a monthly thread where founders and hiring managers post roles, often with their own email (about 4 in 10 posts). The people posting are the people hiring, so they're the most likely to reply.
- **Employer job boards** (Greenhouse, Lever, Ashby), the posting text and the company's own careers and contact pages.
- Emails are **never guessed**. A guessed address bounces or reaches the wrong person. Jobs with no public email are listed separately, to apply on the company site.

> This is an independent prototype. It is not affiliated with or integrated into Elip and has no access to Elip's systems.
> Everything runs on your machine: a local SQLite file, no cloud services required.

---

## Run it

Requires **Node.js 22.13 or later** (it uses the built-in `node:sqlite`). Tested on Node 24.

```bash
npm install
cp .env.example .env.local     # optional: add API keys (see below)
npm run dev                    # http://localhost:3000
```

Then:

1. **Register** (the account is local) and fill in your profile.
2. The first search adds 12 real company boards and this month's HN "Who is hiring?" thread automatically (20–30 seconds once).
3. The home screen is the chat: answer its three questions.

Other commands:

```bash
npm test          # 76 unit/integration tests (no network, in-memory DB)
npm run lint
npx tsc --noEmit
npm run build && npm start   # production build
```

To start over, stop the server and delete the `data/` folder (database and uploaded resumes).

## Environment variables

Everything is optional. Greenhouse, Lever and Ashby need no keys.

| Variable | Purpose |
|---|---|
| `DATABASE_PATH` | SQLite file. Default `./data/jobreach.db` |
| `JOOBLE_API_KEY` | Jooble job search (aggregator). Free key, default quota 100 requests/day. Results cached 12h |
| `HIMALAYAS_API_KEY` | Himalayas remote jobs. Works without a key at a lower limit. `HIMALAYAS_ENABLED=false` turns it off |
| `BRAVE_SEARCH_API_KEY` | Optional public-profile search for recruiters (Brave Search API). Results are shown, never stored (Brave's terms) |
| `CONTACT_SEARCH_PROVIDER` | `brave` or `none`. Defaults to brave when its key is set |
| `ANTHROPIC_API_KEY` | Optional. Claude polishes drafts; output is used only if it passes the fact check. Templates work without it |

`.env.local` is gitignored. Never commit keys.

## What works and what needs credentials

| Integration | Status |
|---|---|
| Hacker News "Who is hiring?" via the public HN Algolia API (posts parsed, obfuscated emails like `name [at] co [dot] com` decoded) | Works, no key |
| Greenhouse Job Board API (list with content, single job with application questions) | Works, no key |
| Lever Postings API (global and EU, paginated) | Works, no key |
| Ashby Job Postings API (with compensation) | Works, no key |
| Careers-page discovery (finds the Greenhouse/Lever/Ashby board behind a company's /careers page) | Works for server-rendered pages |
| Job import by URL: ATS links via API, other pages via schema.org `JobPosting` JSON-LD, LinkedIn by title + company only (never fetched) | Works |
| Shortlists: build from the Radar, anonymised company page, intro request, candidate consent, pipeline to hire and fee | Works (local; the team view is any signed-in user) |
| Chat lists live jobs with no public email too: apply on the company's site, or open a LinkedIn post search in your own browser and paste the hiring post; JobReach reads only the pasted text and saves the email as "added by you" | Works |
| No email: links to LinkedIn's own search for the company page, its recruiters and talent acquisition, and its HR people, plus a connection note under 200 characters built only from the listing and skills your resume proves. Opens in your browser; JobReach never fetches LinkedIn or guesses a profile | Works |
| Himalayas search + single-job liveness check | Works (key in `.env.local`) |
| Jooble search | Works (key in `.env.local`) |
| Contact discovery from postings and company pages, robots.txt respected | Works |
| Email domain check (MX lookup) | Works. It proves the domain takes mail, not that the mailbox exists, and is labelled that way |
| Public profile search | Needs `BRAVE_SEARCH_API_KEY` |
| AI draft polish | Needs `ANTHROPIC_API_KEY` |

## Architecture

Next.js 16 (App Router, server components and server actions), TypeScript, Tailwind 4, SQLite via `node:sqlite`, zod, vitest.

```
migrations/001_init.sql        schema (applied automatically on first start)
src/lib/                       db, auth (scrypt + hashed session tokens), http (SSRF-safe fetch, retries, robots), text utils
src/features/chat/             the chat search: role + place + resume → active jobs with a published hiring email + draft
src/features/jobs/             sources/ (greenhouse, lever, ashby, hn, aggregators) → sync, normalise, dedupe, freshness, search, import
src/features/matching/         skill dictionary + deterministic scoring with reasons and unknowns
src/features/contacts/         evidence-based discovery, ranking, verification status
src/features/applications/     status workflow, events, follow-up dates
src/features/outreach/         fact-only drafts, claim checker, optional AI polish, sent-confirmation
src/app/                       pages + server actions (all inputs validated with zod)
tests/                         vitest suites with mocked HTTP and DNS
```

**Job sources.** `BoardProvider` (per-company ATS boards) and `SearchProvider` (keyword aggregators) are small interfaces. Adding a source means writing one file. ATS boards re-sync when you search, at most every 6 hours.

**Freshness.** A job missing from a *successful* board sync is marked closed. A failed or rate-limited sync never closes anything. A board returning 404 is deactivated and its jobs marked stale. A job not verified in 72h becomes "stale". Aggregator results are labelled "availability unverified".

**Dedupe.** The same job from several sources (by canonical URL, or company + title + location) is merged, preferring the employer's own board.

**Matching (no AI).** Skills 45 (required skills count double), role 25, location 15, employment type 10, experience 5. Every point comes with a sentence. A skill missing from your profile is shown as "not shown in your profile", never as "you lack it". Unknown values get partial credit instead of a guess.

**Contacts.** Categories, in priority order: named in this posting > talent acquisition for this area > official recruiting email > general careers contact > public profile. Statuses: verified from a public source, domain-checked, unverified, stale (90 days), unavailable (removed from the source). Generic inboxes such as privacy@, support@ and accommodations@ are rejected. Personal-looking addresses count only if the employer published them in the posting.

**Outreach.** Templates use only stored facts. `checkDraftClaims` flags skills you haven't listed, experience you don't have, implied relationships, pressure language, and a missing company or role. This runs live as you edit. Nothing is ever sent by the app.

## Security and privacy

- Passwords are hashed with scrypt. Sessions are random tokens, stored hashed, in an httpOnly SameSite cookie.
- Every user-supplied URL goes through an SSRF guard: public http(s) only, no private/loopback IPs, DNS checked on every redirect, max 3 redirects, 2 MB cap.
- Resumes: PDF (checked by magic bytes) or text, 5 MB max, stored outside `public/` with owner-only permissions. Resume use for matching and for outreach are separate opt-ins.
- Keys stay on the server. Logs never contain passwords, keys or resume text.
- No LinkedIn scraping, no automation of other sites, no CAPTCHA bypass, no automatic email.
- You can delete your applications, or your whole account and files, from Profile.

## Known limitations

- **Contact discovery is sparse by design.** Most companies don't publish recruiter emails, and many careers pages are rendered with JavaScript (not executed here). The app says so rather than guessing. You can add a contact you found yourself, with its source.
- **HN coverage is mostly US, Europe and remote.** Fewer India-based roles publish an email, so narrow searches (for example "Frontend Engineer" in Bengaluru) can come back empty. The chat suggests a broader role when that happens.
- Remote jobs restricted to a region ("REMOTE (US only)") are hidden when your places don't include that region. An Indian city counts as India; other city-to-country mapping isn't built.
- The skill dictionary (~110 skills with aliases) misses niche skills.
- Location matching is text-based, with a few city aliases (Bengaluru/Bangalore etc.). There's no geocoding.
- Greenhouse has no EU board endpoint wired up. Lever EU is supported.
- Rate limits live in memory and the DB is a single SQLite file. That's fine for one local user, but needs a shared store for multi-user hosting.
- The SSRF guard checks DNS before connecting. A DNS-rebinding race is theoretically possible; pin the resolved IP for hosted use.
- Jooble returns snippets, not full descriptions, so its matches have fewer reasons.

## Demo script (about 3 minutes)

Before recording: sign in, open `/pipeline` and click **Add 6 labelled sample candidates**. Keep a second (private) browser window open for the company and candidate links.

1. **The problem (20s).** "In this model, companies pay only when they hire. The hard part is getting companies to answer. Nobody replies to 'use our platform'. They reply to 'here are people for the role you just opened'."
2. **Signal (30s).** **Radar** → *Roles in India*. "These companies opened roles on their own career boards in the last two weeks. 36% of open roles out there are stale, so those don't count." Point at a role with "1 fit · Build shortlist".
3. **Shortlist (20s).** Click **Build shortlist**. On the pipeline, show the company link and the ready email to their hiring contact. Click "I sent it".
4. **The company (35s).** Open the company link in the private window. "No login, no names. Here are the skills their posting asks for, and the resume lines that prove them." Click **Request intro**.
5. **The candidate (25s).** Back on the pipeline the stage reads "Company asked · waiting for candidate". Open the candidate's link: "Razorpay wants to meet you." Click **Yes, introduce me**.
6. **To fee (30s).** Pipeline: copy the intro email, **Mark interviewing**, type 28,00,000 INR, **Mark hired**. The tiles show ₹2,80,000 earned and the refund date. "Every step is taken by the side it belongs to. Nothing is guessed, scraped or sent by the app."
7. **Close (15s).** "Candidates get a warm intro instead of a portal. The company gets a shortlist for a role it's filling right now. And the platform gets paid for the hire."
