# Samara PT Job Finder

Daily pipeline: pulls PT aide / rehab tech listings for NY + NJ from Adzuna → dedupes into D1 → Claude scores each new listing against Samara's DPT-track profile → surfaces only the good ones on a phone-friendly dashboard (and optional email digest).

## Deploy (10 minutes)

```bash
# 1. Database — DONE: `samara-jobs` (3cda7d10-c816-4ad7-98b4-7b080dfe12fd) already
#    exists with schema applied, and wrangler.toml carries the real id.

# 2. Secrets
wrangler secret put ADZUNA_APP_ID      # free key: developer.adzuna.com
wrangler secret put ADZUNA_APP_KEY
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put ACCESS_KEY         # any random string, e.g. openssl rand -hex 16

# Optional email digest (resend.com free tier):
wrangler secret put RESEND_API_KEY
wrangler secret put DIGEST_TO          # comma-separated: samara@..., you@...

# 3. Ship
wrangler deploy

# 4. First run (backfills last 7 days) + verify
curl "https://samara-job-finder.<your-subdomain>.workers.dev/run?key=<ACCESS_KEY>"
```

Dashboard: `https://.../?key=<ACCESS_KEY>` — bookmark it on Samara's phone. Add a custom route (e.g. `jobs.mehtahouse.cc`) in the Cloudflare dashboard when ready.

## How scoring works
Each new listing gets one Claude call (haiku) returning:
- **score 1–10** — overall fit
- **hours_countable** — yes/no/unclear: will she work under licensed PTs (PTCAS hours)
- **setting** — outpatient / inpatient / snf / pediatric / home_health / other
- **why** — one-line rationale

Only listings ≥ `MIN_SCORE` (default 6) surface. Tune the profile and thresholds in `wrangler.toml` — no code changes needed.

## Dashboard (mobile-first)
Built for a phone: bottom tab bar, collapsed cards that expand on tap, dark mode,
and "Add to Home Screen" support (`/manifest.json` + inline icon) so it opens
standalone without browser chrome.

- **Jobs** — unhandled matches ≥ MIN_SCORE. Each card collapses to score, title,
  employer, location, hours-countable, setting and pay; tap to expand for Claude's
  rationale, the full listing text, and the actions.
- **Saved** — ☆-bookmarked jobs, kept regardless of status.
- **Map** — active matches on OpenStreetMap (teal = 8+, amber = 6–7); pins stacked
  at one clinic are fanned out so each stays tappable.
- **Applied / All** — application history and the full scored table.

Filter chips (All / Hours count / Score 8+) filter client-side. Applied and Skip
animate the card away with an Undo toast. HTML responses are `no-store` so a
bookmarked phone never renders a stale list.

`/run?days=N&key=…` overrides `MAX_DAYS_OLD` for one-off backfills.

## Cost
Workers + D1 free tier, Adzuna free, ~30–50 haiku calls/day ≈ pennies/month.

## Gotchas
- `wrangler.toml` has `REPLACE_WITH_DATABASE_ID` — deploy fails until you paste the real D1 id.
- After the first backfill run, consider dropping `MAX_DAYS_OLD` to `2` so daily runs stay light.
- Adzuna free tier is rate-limited (~250 calls/day); current config uses 14/day. Fine.
- If a source returns errors, they show in the dashboard header and the `runs` table — watch for a source going quiet for days.
- Resend's `onboarding@resend.dev` sender works for testing only; verify a domain (mehtahouse.cc) for real delivery.

## Roadmap (v2, in Claude Code)
1. **JSearch source** (RapidAPI, Google Jobs) — second aggregator, same normalize/dedupe path.
2. **Direct employer endpoints** — JAG-One, Ivy Rehab, Kessler/Select Medical, Professional PT, RWJBarnabas, Hackensack Meridian. Most run Workday/iCIMS/Greenhouse with predictable JSON endpoints; add one file per employer under `src/sources/`.
3. **Setting-diversity nudge** — once hours accumulate in one setting, up-weight listings in settings she hasn't covered.
4. **Failure alerts** — email when a source returns 0 results for 3+ consecutive runs.
