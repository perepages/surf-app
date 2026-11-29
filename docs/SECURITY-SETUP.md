# Security setup (release 0.9.0)

The manual steps that go with the security fixes of 2026-11-29 (docs/SECURITY.md). **Do them in
this order:** each step keeps the live app working.

## 1. Database: migration 25 (before the release)

Supabase dashboard → SQL editor → paste and run
`supabase/migrations/20261129000025_security_hardening.sql`.

It only adds things (the rating function, admin functions, the public read rule for the
forecast files, bucket limits, aggregate-only reports), so app 0.8.x keeps working.

## 2. Admin account (Supabase Auth)

1. **Authentication → Users → Add user → Create new user**: your email, tick
   "Auto Confirm User", leave the password empty (you sign in with an email link).
2. SQL editor (put your email in the quotes; it never goes in a file):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
3. **Authentication → URL Configuration**: Site URL `https://meridianswell.vercel.app`; under
   Redirect URLs add `https://meridianswell.vercel.app/admin` and `http://localhost:5173/admin`.
4. **Authentication → Sign In / Providers**: turn OFF "Allow new users to sign up". Your
   existing account can still sign in with the link; nobody else can create one.

## 3. Cloudflare Turnstile (free)

1. Cloudflare dashboard → **Turnstile → Add widget**: name "MeridianSwell ratings", hostnames
   `meridianswell.vercel.app` and `isitworthsurf.vercel.app`, widget mode **Invisible**.
2. Copy the **Site key** and the **Secret key**.

## 4. Vercel environment variables (Project → Settings → Environment Variables)

Add, for Production and Preview:

| Name | Value |
|---|---|
| `VITE_TURNSTILE_SITE_KEY` | the Turnstile site key (public) |
| `TURNSTILE_SECRET_KEY` | the Turnstile secret key |
| `RATING_SIGNING_KEY` | SQL editor: `select public.rating_signing_key_hex();` (64 characters) |

Put the same three in your local `.env` too (optional: without them `npm run dev` uses
Cloudflare's test keys, and only ratings can't be sent locally).

A production build **fails on purpose** if `VITE_TURNSTILE_SITE_KEY` is missing.

## 5. Release

Push `main` (Vercel deploys 0.9.0). Check: `/`, a spot page, `/admin` sign-in, and send one real
rating.

## 6. Database: migration 26 (after the release)

SQL editor → run `supabase/migrations/20261129000026_close_direct_rating_insert.sql`. From now
on the only way to add a rating is through `/api/rate` (Turnstile + signed request).

## 7. Remove the old secrets from Vercel

Delete `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL` and `ADMIN_PASSWORD` from Vercel; no code
uses them any more. Optional but cheap: rotate the Supabase secret key afterwards (new key in
GitHub Actions secrets + local `.env`), so any copy left in Vercel's history is useless.

## 8. GitHub settings (repo → Settings)

- **Code security**: turn on Secret scanning + Push protection, Dependabot alerts + Dependabot
  security updates, CodeQL (Code scanning → Default setup).
- **Branches → Add branch ruleset / protection for `main`**: require a pull request; require
  status checks to pass: `Python tests`, `Web lint, build, CSP`, `npm audit (high/critical)`,
  `pip-audit (high/critical)`, `gitleaks (whole history)` (they appear in the list after the CI
  workflow has run once). Block force pushes.

## How to check it (any time)

- Locally: `npm --prefix web run build` (fails if the CSP hashes are stale),
  `python -m unittest discover -s jobs/tests -t .`, and the CSP smoke test:
  `node web/scripts/serve-dist.mjs 4177` in one terminal, then
  `CHROME_PATH=... URL=http://localhost:4177 npm --prefix web run csp:smoke`.
- Live headers: `curl -sI https://meridianswell.vercel.app/ | grep -i content-security`.
