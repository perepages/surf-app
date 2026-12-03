# MeridianSwell: handoff

Written 2026-12-03, before pausing the Claude plan, so a future Claude Code session (or a
person) can pick the project up cold. **`CLAUDE.md` is the full history and the rules**: Claude
Code reads it automatically when it opens this folder. This file is the short version: what
runs where, what you need to have at hand, and what to do next.

Live version at the time of writing: **app 0.10.4** (PR #14, `main` = `6f133f0`).

---

## 1. Picking it up again with Claude Code

1. Open this folder (`surf-app`) in Claude Code (desktop app, Code tab, or `claude` in a terminal here).
2. Make sure `.env` is in the folder (see section 4). Without it the jobs and checks can't run locally.
3. First message, for example:
   > Read CLAUDE.md and docs/HANDOFF.md. Check that the live site, the scheduled jobs and the
   > database are healthy (step 7 below), then tell me what's next.
4. Claude follows the rules in `CLAUDE.md` (one step at a time, ask before new libraries,
   update the Status section, releases through a pull request).

Nothing in the app depends on Claude or an Anthropic key: cancelling the plan only stops new
changes, not the app.

---

## 2. What runs where (all free plans)

| Piece | Where | Account / place |
|---|---|---|
| Code | GitHub `perepages/surf-app` (public). Work branch `demo/new-design`, live branch `main` | github.com/perepages |
| Website + `/api/*` functions | Vercel, project root `web/`, deploys `main` automatically | `https://meridianswell.vercel.app` (`isitworthsurf.vercel.app` redirects to it) |
| Database, file storage, auth, timers | Supabase (Postgres + Storage + Vault + pg_cron) | your Supabase project |
| Hourly/3-hourly collect, nightly train, CI | GitHub Actions (`.github/workflows/`) | repo Actions tab |
| Contact inbox | Gmail `infopagesworkbench@gmail.com` (recovery = your personal mail) | shown in the app footer |
| Rating anti-spam | Cloudflare Turnstile (invisible widget) | your Cloudflare account |
| Cam images | Windy Webcams API v3 (key) | windy.com developer account |
| Forecast, buoys, stations | Open-Meteo, Puertos del Estado PORTUS, Meteocat (no keys) | none |

Timers: Supabase `pg_cron` starts **collect** every 3 h (`7 */3 * * *` UTC, migration 22) and
**train** nightly (`23 3 * * *` UTC, migration 27) via GitHub's API. GitHub's own schedules are
a backup and skip themselves when the Supabase-started run already happened.

---

## 3. Dates and things that stop on their own

| When | What | What to do |
|---|---|---|
| **2027-11-26** | GitHub token in Supabase Vault (`github_actions_token`, "surf-app scheduler") expires. Jobs then only run from GitHub's late backup schedule, with **no alert** | New fine-grained token (only `surf-app`, Actions read+write), then in the Supabase SQL editor: `select vault.update_secret((select id from vault.secrets where name = 'github_actions_token'), '<new token>');` |
| 60 days without commits | GitHub disables the **backup** schedules (Supabase-started runs keep working) | Any commit, or re-enable in Actions |
| ~7 days without activity | Supabase pauses a free project | The collect job keeps it awake; if jobs stop, restore it in the dashboard |
| A job failing | GitHub emails every failed run | Actions tab; disable the workflow if it can't be fixed soon |
| 80% of a free limit | Nightly `usage_check` step fails (GitHub emails you) | `/admin` shows the "Free plan" panel; `docs/free-plan-limits.md` lists fixes |

---

## 4. Secrets: names and where they live (values are NEVER in git)

Keep a copy of the local `.env` in a password manager: it is the only file with every value.
Template with all names: `.env.example`.

| Name | Local `.env` | GitHub Actions secrets | Vercel env | Notes |
|---|---|---|---|---|
| `SUPABASE_URL` | yes | yes | no | |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | yes | **no** (removed 0.9.0) | new-style `sb_secret_…` key, name `jobs_nov_2026` |
| `WINDY_API_KEY` | yes | yes | no | name `jobs_nov_2026` on Windy |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | yes | yes | no | push alerts; `VAPID_SUBJECT` still says isitworthsurf (works) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | yes | no | yes (Prod + Preview) | public by design |
| `VITE_VAPID_PUBLIC_KEY` | yes | no | yes | public; must pair with the private key |
| `VITE_TURNSTILE_SITE_KEY` | yes | no | yes | public |
| `TURNSTILE_SECRET_KEY`, `RATING_SIGNING_KEY` | yes | no | yes | server-side only (`web/api/rate.ts`) |
| `github_actions_token` | no | no | no | **Supabase Vault** only (see section 3) |

Admin (`/admin`): Supabase Auth email link + the `admins` table, no password. Local shortcut:
`npm --prefix web run admin-link`.

New VAPID keys break every existing alert; `npm --prefix web run vapid-keys` refuses to
overwrite without `--force`.

---

## 5. Everyday commands (PowerShell, from the repo root)

```powershell
npm --prefix web ci                       # once, after a fresh clone
npm --prefix web run dev                  # app at http://localhost:5173 (reads root .env)
npm --prefix web run build                # production build (also checks the CSP hashes)
npm --prefix web run lint
npm --prefix web run physics-parity       # TS scorer == Python scorer
npm --prefix web run share-kit            # og.png, A5 poster, QR, beach flyers (CA/ES)
python -m unittest discover jobs/tests    # Python tests
python jobs/check_connections.py          # are all keys and services reachable?
python -m jobs.collect --only forecast --dry-run
python jobs/add_spot.py --dry-run         # add a new spot (interactive)
.\clean.ps1 -DryRun                       # what rebuildable folders take space
```

Local Python is 3.10 (collectors are stdlib only; training needs `jobs/requirements.txt`).
Heavy libraries never go on the laptop (see `CLAUDE.md` rules).

---

## 6. How a release works

1. Work on `demo/new-design`; bump `web/package.json` `version` (it is stored with every rating).
2. Commit, push the branch.
3. Open a PR to `main` (https://github.com/perepages/surf-app/compare/main...demo/new-design).
   Direct pushes to `main` are refused (ruleset).
4. Wait for the 5 required checks: Python tests, Web lint/build/CSP, npm audit, pip-audit,
   gitleaks. Merge.
5. Vercel deploys in ~1 min. Database changes = a new file in `supabase/migrations/`, applied
   by hand in the Supabase SQL editor **before** merging code that needs it.

The GitHub CLI is not installed on this laptop; PRs are opened in the browser.

---

## 7. Health check (5 minutes)

- Site: https://meridianswell.vercel.app opens, a spot page shows today's hours.
- "Forecast not updated since…" banner on a spot page = collect hasn't run for > 4 h.
- GitHub Actions: "Hourly collect" runs about every 3 h and is green; "Nightly train" once a day.
- Supabase: Database > `cron.job` has `dispatch-collect` and `dispatch-train` active.
- `/admin`: ratings, visits, and the "Free plan" usage bars.

---

## 8. State of the AI (2026-12-03)

- Scores shown = physics rules (`web/src/scoring/physics.ts` = `jobs/physics.py`).
- AI model: **none active yet**. It needs 30 older + 10 recent (14-day) ratings, per spot or
  across all spots. Real ratings so far: 1 (Barceloneta, 30 Nov) + 3 imported past sessions
  (Vilanova). Ratings 78 and 80 are my own tests, hidden on purpose.
- The public chart shows only days with >= 3 ratings (privacy rule); training uses every
  non-hidden rating.

---

## 9. What to do next (in this order)

1. Print one flyer sheet at 100% and **scan the QR**, then hand them out
   (`web/share-kit/flyers/flyers-4-per-a4-{ca,es}.pdf`).
2. Check 0.10.4 on a real phone (install, rate, alert, tap the alert: push delivery to a phone
   was never confirmed).
3. **Surf etiquette + local rules** on every spot page (a Principle, not built).
4. **"My sessions" + private ratings** (a Principle; also gives people a reason to rate).
5. "How was it?" opt-in reminder after a good window (more ratings = AI sooner).
6. Trust score per device / weight ratings by agreement with buoy + wind (a Principle).
7. Small fixes: location check stuck on "Checking…" if the prompt is ignored; `/admin`
   "last forecast stored X h ago"; 320 px top bar; Safari < 16.4 `color-mix`.
8. Decisions waiting on me: rating without a forecast (`/rate` when the forecast fails);
   Barcelona beach cams (needs Ajuntament permission); Castelldefels YouTube embed;
   chart "1 rating" markers (optional migration); change GitHub secret `VAPID_SUBJECT`.
9. Dependabot: GitHub reported 61 known vulnerabilities on `main` (5 critical) on 2026-12-03.
   Review the open Dependabot PRs; **don't merge numpy 2.x** (breaks the pinned scikit-learn).

The full open-items list is at the end of `CLAUDE.md` Status.

---

## 10. Things that are NOT in git (only on this laptop / OneDrive)

| Path | What | Keep? |
|---|---|---|
| `.env` | every secret value | **yes: also copy to a password manager** |
| `designs/` | design handoff, mockup HTML, original spot photos (3-9 MB each) | yes |
| `my_old_data/` | old session screenshots/video used by `jobs/import_past.py` | yes |
| `explore_out/` | backtest + explore reports, has raw PORTUS buoy data (never publish) | rebuildable |
| `outreach/` | beta outreach, names/contacts of real people (ignored on purpose) | yes, private |
| `web/scripts/tiktok-ad/`, `web/share-kit/tiktok/` | TikTok ad work, not committed | your call |
| `web/share-kit/flyer-options/` | the 5 flyer drafts (C was chosen) | can delete |
| `C:\Users\pages\surf-app-data\surf.db` | old SQLite prototype (80 local-only buoy readings) | not needed (decided 2026-11-22) |

### claude.ai artifacts (may not stay viewable without the plan)

All of them are already built into the app; they are references only. To keep a copy: open
the link, then Ctrl+P > "Save as PDF" into `designs/`.

- Spot page three-tier layout (chosen, step 56): https://claude.ai/artifact/KaRKBbFDieKALgTxF7YEAL
- "How to use" page preview (step 57): https://claude.ai/artifact/2DBVvgB6XCd6x6eNLzVrBw
- Redesign options canvas, "A final" (step 24): https://claude.ai/artifact/54XbAZFVxhvnrzmuCSknWE
- Original Claude Code prompts doc (the first plan): https://claude.ai/artifact/Y7j13vqdDSbRtHTdNuBAuK

---

## 11. Other docs in this repo

- `CLAUDE.md`: rules, principles, full step-by-step history, open items.
- `docs/surf_theory.md`: the physics behind the score.
- `docs/SECURITY.md`, `docs/SECURITY-SETUP.md`: security model and the manual setup steps.
- `docs/free-plan-limits.md`: when each free limit runs out and the cheapest fixes.
- `README.md`: setup basics.
- `supabase/migrations/`: every database change, in order (1-27 applied).
