# MeridianSwell (surf-app)

A self-learning surf forecast for the Garraf coast and Barcelona. The app shows a forecast
scored by surf physics, surfers rate how it really was, and every night a model retrains on
those ratings (plus buoy, wind station and cam data) to correct the forecast for each spot.
A new model is used only if it beats the current one. See [CLAUDE.md](CLAUDE.md) for the full
plan, rules and status.

Live: <https://meridianswell.vercel.app> · Weather data by [Open-Meteo.com](https://open-meteo.com/).

## How it runs

```
Supabase pg_cron ──(every 3 h, :07 UTC)──> GitHub Actions "Hourly collect"
                 ──(03:23 UTC)───────────> GitHub Actions "Nightly train"

Hourly collect:  Open-Meteo forecast + tide -> `forecasts` + forecast files (bucket `forecast-files`)
                 PORTUS buoys -> `observations` (training only, never shown)
                 Windy cam snapshot -> `snapshots` (WebP, kept 7 days)
                 measured weather for ratings (Meteocat) -> `ratings.weather_measured`
                 predictions (physics + AI) -> `predictions`; surf alerts (web push)
Nightly train:   per-spot / general model, activated only if it beats physics and the current
                 model on the last 14 days; predictions; free-plan 80% check

Browser ──> /api/forecast (Vercel, CDN-cached 10 min): forecast file + public extras
        ──> /api/rate (Vercel): Cloudflare Turnstile check, signed rating -> submit_rating()
```

The browser never calls Open-Meteo, and reads Supabase only with the public key (row-level
security; raw ratings are not readable publicly). GitHub's own schedules stay as a backup and
skip themselves when the Supabase-started run already did the work.

## Folder structure

```
surf-app/
├── web/                     The app: React + Vite + TypeScript + Tailwind, mobile-first PWA
│   ├── src/spot/            Home page, spot page, About, top bar, strings (CA / ES / EN)
│   ├── src/lib/             Data: forecast files, spot list, ratings, alerts, admin sign-in
│   ├── src/scoring/         physics.ts (line-by-line copy of jobs/physics.py) + resolveScore
│   ├── src/components/      Rating form, alert + settings sheets, chart, privacy, /admin
│   ├── api/                 Vercel functions: forecast.ts, rate.ts
│   ├── sw/                  Hand-made service worker (built to dist/sw.js)
│   ├── scripts/             CSP, parity, share kit, VAPID keys, admin link, measure
│   └── vercel.json          Rewrites, cache + security headers (CSP)
├── jobs/                    Python jobs, run by GitHub Actions
│   ├── collect.py           Runs the collectors (--only forecast|buoy|cam|rating_weather)
│   ├── collect_forecast.py  Open-Meteo -> forecasts + forecast files; thinning + pruning
│   ├── collect_buoy.py      PORTUS buoys (unofficial JSON API)
│   ├── collect_cam.py       Windy cam -> private `snapshots` bucket
│   ├── rating_weather.py    Meteocat XEMA readings for each rating
│   ├── physics.py           Surf physics score (waves, shape, comfort, safety)
│   ├── train.py, predict.py, reasons.py, notify.py, usage_check.py, fresh_check.py
│   ├── add_spot.py          Guided: add a spot (cams, buoys, orientation, swell window)
│   ├── backtest*.py, explore.py, coastline.py, cam_area.py   Local analysis (never publish)
│   ├── tests/               python -m unittest discover jobs/tests
│   ├── requirements.txt          Training (scikit-learn etc., pinned)
│   ├── requirements-push.txt     pywebpush: installed ONLY in Actions
│   └── requirements-images.txt   Pillow: installed ONLY in Actions
├── supabase/migrations/     SQL migrations, applied by hand in order in the SQL editor
├── .github/workflows/       collect.yml, train.yml, check.yml, ci.yml (checks on every PR)
├── docs/                    SECURITY.md, SECURITY-SETUP.md, free-plan-limits.md, surf_theory.md
├── clean.ps1                Frees rebuildable disk space (asks first)
└── collector/, rate.py, status.py, requirements.txt   Old local prototype (superseded)
```

`.env`, `my_old_data/`, `designs/`, `explore_out/` stay local (git-ignored or uncommitted).

## Run it locally

1. Copy `.env.example` to `.env` and fill in the values (never commit it).
2. Web:
   ```powershell
   npm --prefix web install
   npm --prefix web run dev
   ```
   Checks: `npm --prefix web run build` (type check + build + CSP hashes), `npm --prefix web run
   lint`, `npm --prefix web run physics-parity` (after changing either physics file),
   `npm --prefix web run csp:smoke`.
3. Jobs (no scheduling on the laptop; the stdlib-only collectors work on Python 3.10+):
   ```powershell
   python -m jobs.collect_forecast --dry-run --show 2
   python -m unittest discover jobs/tests
   ```
   Training locally needs `pip install -r jobs/requirements.txt`. Never install the push or
   image requirements locally.

## Releasing

`main` is protected: push the branch, open a pull request, wait for the 5 checks (Python tests,
web lint/build/CSP, npm audit, pip-audit, gitleaks), merge. Vercel deploys production from
`main`. Bump `web/package.json` (stored with every rating as `app_version`). Apply any new
migration in the Supabase SQL editor **before** merging code that needs it.

## Admin

`/admin` signs in with a Supabase email link (no password); only accounts in the `admins`
table can do anything. Without email: `npm --prefix web run admin-link` (laptop only, needs the
service key in `.env`) opens a one-time sign-in link in your default browser.

## Secrets

Keys live only in `.env` locally, GitHub Actions secrets and Vercel env vars. Only `VITE_*`
variables reach the browser (Supabase URL + publishable key, VAPID public key, Turnstile site
key). Vercel holds no Supabase secret key. The GitHub token that lets Supabase start the
workflows is in Supabase Vault (`github_actions_token`, expires 2027-11-26).

## Surf alerts (web push) setup

1. `npm --prefix web run vapid-keys` writes `VITE_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and
   `VAPID_SUBJECT` into `.env` (once; it refuses to replace existing keys).
2. GitHub > Settings > Secrets and variables > Actions: `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
3. Vercel > Environment Variables: `VITE_VAPID_PUBLIC_KEY` (Production + Preview), redeploy.
   Never put the private key in Vercel.
4. "Hourly collect" > Run workflow > "Send a test surf alert" checks delivery.

Phones: Android works in a tab or installed. iPhone needs iOS 16.4+ and the app added to the
Home Screen, opened from the icon, then "Alert me" on a spot.

## Freeing disk space

```powershell
powershell -ExecutionPolicy Bypass -File .\clean.ps1 -DryRun
```
